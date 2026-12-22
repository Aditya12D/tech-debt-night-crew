import fs from "node:fs";
import path from "node:path";
import { loadState } from "./state.mjs";
import { createSonarClient } from "./sonar.mjs";

export function loadRunLog(runsDir, runId) {
  const file = path.join(runsDir, `${runId}.jsonl`);
  if (!fs.existsSync(file)) return [];
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean);
  const events = [];
  for (const line of lines) {
    try { events.push(JSON.parse(line)); } catch { /* ignore */ }
  }
  return events;
}

// A gate fetched now beats the one stored when the PR opened (SonarCloud may have finished since).
function effectiveGate(x, prGates) {
  const live = x.prUrl ? prGates[x.prUrl] : null;
  return live ?? x.prGate ?? null;
}

// SonarCloud failing a PR makes it a failure, whatever status the crew stored at the time.
const isGateFailure = (x) => x.status === "gate-failed" || (x.status === "fixed" && x.prGate === "ERROR");
const isFix = (x) => (x.status === "fixed" || x.status === "dry-run-fixed") && !isGateFailure(x);

// Later PRs with the same diff as an earlier one (same patch id) point at that earlier PR.
function markDuplicates(items) {
  const firstByPatch = new Map();
  return items.map((x) => {
    if (!x.patchId || !x.prUrl) return x;
    const first = firstByPatch.get(x.patchId);
    if (!first) {
      firstByPatch.set(x.patchId, x.prUrl);
      return x;
    }
    return first === x.prUrl ? x : { ...x, duplicateOf: first };
  });
}

export function summarizeRun({ state, runId, config, events = [], prGates = {} }) {
  const completed = Object.entries(state.completed || {})
    .map(([key, v]) => ({ key, ...v }))
    .map((x) => ({ ...x, prGate: effectiveGate(x, prGates) }));
  const fixed = completed.filter(isFix);
  const gateFailed = completed.filter(isGateFailure);
  const covered = completed.filter((x) => x.status === "covered");
  const needsHuman = completed.filter((x) => x.status === "needs-human");
  const failed = completed.filter((x) => x.status === "failed");

  const inRun = (x) => x.runId === runId;
  // In state order, so the first PR with a given diff is the one to keep.
  const runPrs = markDuplicates(completed.filter((x) => inRun(x) && (isFix(x) || isGateFailure(x))));
  const lastRunFixed = runPrs.filter(isFix);
  const lastRunGateFailed = runPrs.filter(isGateFailure);
  const lastRunCovered = covered.filter(inRun);
  const lastRunNeedsHuman = needsHuman.filter(inRun);
  const lastRunFailed = failed.filter(inRun);

  // Shift telemetry derived from the actual run log (not guessed from state).
  const timed = events.filter((e) => e.ts).map((e) => Date.parse(e.ts)).filter((n) => Number.isFinite(n));
  const startedAt = timed.length ? new Date(Math.min(...timed)).toISOString() : null;
  const endedAt = timed.length ? new Date(Math.max(...timed)).toISOString() : null;
  const durationMs = timed.length ? Math.max(...timed) - Math.min(...timed) : 0;

  const hasMsg = (re) => events.filter((e) => re.test(e.msg || ""));
  const gateEvents = hasMsg(/quality gate status/i);
  const lastGate = gateEvents.length ? gateEvents[gateEvents.length - 1]?.data?.status : null;
  // Every restart of a shift appends to the same log, so restarts = starts - 1.
  const restarts = Math.max(0, hasMsg(/Night Shift starting/).length - 1);
  const tirionEvents = hasMsg(/Invoking Tirion headlessly/i);
  const checkpointEvents = hasMsg(/checkpoint saved/i);
  const pollEvents = hasMsg(/No safe actionable SonarQube issues found/i);
  const prs = fixed.map((x) => x.prUrl).filter(Boolean);

  // Every WARN/ERROR in the log, grouped, so the report owns up to each hiccup instead of hiding it.
  const problemMap = new Map();
  for (const e of events) {
    if (e.level !== "WARN" && e.level !== "ERROR") continue;
    const k = `${e.level}|${e.agent}|${e.msg}`;
    const p = problemMap.get(k) || { level: e.level, agent: e.agent, msg: e.msg, count: 0 };
    p.count += 1;
    problemMap.set(k, p);
  }

  return {
    runId,
    generatedAt: new Date().toISOString(),
    target: {
      repo: `${config.targetRepoOwner}/${config.targetRepoName}`.replace(/^\//, ""),
      branch: config.targetDefaultBranch,
      sonarProject: config.sonar.projectKey,
    },
    totals: {
      fixed: fixed.length,
      needsHuman: needsHuman.length,
      failed: failed.length + gateFailed.length,
      covered: covered.length,
    },
    thisRun: {
      fixed: lastRunFixed,
      gateFailed: lastRunGateFailed,
      covered: lastRunCovered,
      needsHuman: lastRunNeedsHuman,
      failed: lastRunFailed,
    },
    problems: [...problemMap.values()],
    shift: {
      startedAt,
      endedAt,
      durationMs,
      durationHours: Number((durationMs / 3600000).toFixed(2)),
      sonarqubePolls: pollEvents.length,
      tirionInvocations: tirionEvents.length,
      omegaCheckpoints: checkpointEvents.length,
      resumeEvents: restarts,
      endGateStatus: lastGate || null,
    },
    evidence: {
      log: `runs/${runId}.log`,
      jsonl: `runs/${runId}.jsonl`,
      report: `runs/${runId}-morning-report.md`,
      summary: `runs/${runId}-summary.json`,
      // A real kill in this run is its own proof; otherwise point at the deterministic test.
      pullThePlugProof: restarts ? `runs/${runId}.log` : "runs/CRASH-RESUME-PROOF.md",
      prs,
    },
    activeJob: state.activeJob,
    stats: state.stats,
  };
}

export function renderMorningReport(summary) {
  const lines = [];
  const s = summary.shift || {};
  lines.push("# Night Shift Morning Report");
  lines.push("");
  lines.push(`> ${headline(summary)}`);
  lines.push("");
  lines.push(`- Run: \`${summary.runId}\``);
  lines.push(`- Generated: ${summary.generatedAt}`);
  lines.push(`- Target: \`${summary.target.repo || "(local repo)"}\` (branch: \`${summary.target.branch}\`)`);
  if (summary.target.sonarProject) lines.push(`- SonarQube project: \`${summary.target.sonarProject}\``);
  lines.push("");

  lines.push("## Shift summary");
  lines.push("");
  lines.push(`- On watch from **${s.startedAt || "unknown"}** to **${s.endedAt || "unknown"}** (${s.durationHours ?? 0} h).`);
  lines.push(`- Quality gate at the end of the shift: **${s.endGateStatus || "not observed"}**`);
  const t = summary.thisRun;
  const thisShiftCovered = (t.covered || []).length;
  lines.push(`- This shift: **${t.fixed.length} fixed**, **${t.needsHuman.length} need you**, **${(t.failed || []).length + (t.gateFailed || []).length} failed**, **${thisShiftCovered} skipped as already covered**.`);
  lines.push(`- All shifts so far: ${summary.totals.fixed} fixed, ${summary.totals.needsHuman} need you, ${summary.totals.failed} failed, ${summary.totals.covered} skipped as already covered.`);
  lines.push("");

  lines.push("## What the crew did while you slept");
  lines.push("");
  lines.push(`- SonarQube issue polls: **${s.sonarqubePolls ?? 0}** (the crew kept watching even when the queue was empty).`);
  lines.push(`- Tirion fix invocations: **${s.tirionInvocations ?? 0}**`);
  lines.push(`- Omega checkpoints saved: **${s.omegaCheckpoints ?? 0}**`);
  lines.push(`- Restarts recovered (pull-the-plug): **${s.resumeEvents ?? 0}**`);
  lines.push("");

  lines.push("## Fixed in this run");
  if (summary.thisRun.fixed.length === 0) {
    lines.push("");
    lines.push("- No issues were fully fixed in this run.");
  } else {
    lines.push("");
    for (const item of summary.thisRun.fixed) {
      const pr = item.prUrl ? ` - PR: ${item.prUrl}` : "";
      const dup = item.duplicateOf ? ` (duplicate of ${item.duplicateOf})` : "";
      lines.push(`- \`${item.key}\`${pr}${item.title ? ` - ${item.title}` : ""}${dup}`);
    }
  }
  lines.push("");

  lines.push("## What went wrong");
  lines.push("");
  for (const x of wentWrong(summary)) lines.push(`- ${x.text}`);
  lines.push("");

  lines.push("## Your move");
  lines.push("");
  for (const x of yourMove(summary)) lines.push(`- ${x.text}`);
  lines.push("");

  lines.push("## Evidence");
  lines.push("");
  lines.push(`- Run log: \`${summary.evidence.log}\``);
  lines.push(`- Structured events: \`${summary.evidence.jsonl}\``);
  lines.push(`- Pull-the-plug proof: \`${summary.evidence.pullThePlugProof}\``);
  lines.push("");

  lines.push("## Honesty / limits");
  lines.push("");
  lines.push("- Only safe, scoped SonarQube issues were attempted.");
  lines.push("- No changes were merged automatically; fixes are pushed as PRs/branches only after verification.");
  lines.push("- If a fix could not be verified, it was marked as needs-human and not published as a clean fix.");
  lines.push("- Omega logs `OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT`; our branch/PR tools are idempotent to compensate.");
  if (summary.activeJob) {
    lines.push(`- The run ended with an active job still recorded: \`${summary.activeJob.issueKey}\` at step \`${summary.activeJob.step}\` (this should resume on next start).`);
  }
  lines.push("");
  lines.push("— Scout, Fixer, Verifier, Publisher and Reporter, signing off.");
  lines.push("");

  return lines.join("\n");
}

// "What went wrong", one entry per line; tone is "bad", "warn" or "ok" (for the dashboard).
// Shared by the Markdown report, the dashboard and the chat message, so they never disagree.
export function wentWrong(summary) {
  const t = summary.thisRun;
  const problems = summary.problems || [];
  const gateFailed = t.gateFailed || [];
  const prs = [...t.fixed, ...gateFailed];
  const out = problems.map((p) => ({ tone: p.level === "ERROR" ? "bad" : "warn", text: `${p.count}x ${p.level} [${p.agent}] ${p.msg}` }));
  for (const x of gateFailed) {
    out.push({ tone: "bad", text: `SonarCloud's quality gate failed on ${x.prUrl}: local tests passed, but the fix did not satisfy Sonar.` });
  }
  for (const x of prs.filter((p) => p.duplicateOf)) {
    out.push({ tone: "warn", text: `${x.prUrl} carries the same change as ${x.duplicateOf}.` });
  }
  if (!out.length) out.push({ tone: "ok", text: "Nothing. Suspicious, but true: the log has no warnings or errors." });
  return out;
}

// "Your move", one entry per thing a human should do; tone "bad" means do not merge.
export function yourMove(summary) {
  const t = summary.thisRun;
  const out = [];
  for (const x of t.fixed.filter((f) => f.prUrl)) {
    if (x.duplicateOf) out.push({ tone: "warn", pr: x.prUrl, text: `Close ${x.prUrl}: it is the same change as ${x.duplicateOf}.` });
    else if (x.prGate === "OK") out.push({ tone: "ok", pr: x.prUrl, text: `Review and merge ${x.prUrl} (SonarCloud check passed; the crew never merges its own work).` });
    else out.push({ tone: "info", pr: x.prUrl, text: `Review ${x.prUrl} (SonarCloud check not reported yet; the crew never merges its own work).` });
  }
  for (const x of (t.gateFailed || []).filter((f) => f.prUrl)) {
    out.push({ tone: "bad", pr: x.prUrl, text: `Do not merge ${x.prUrl}: its SonarCloud check failed. Fix it by hand or close it.` });
  }
  for (const item of t.needsHuman) out.push({ tone: "warn", text: `Needs a human: \`${item.key}\` - ${item.reason || "needs review"}` });
  for (const item of t.failed || []) out.push({ tone: "bad", text: `Failed: \`${item.key}\` - ${item.reason || "see the run log"}` });
  for (const item of t.covered || []) out.push({ tone: "info", text: `Nothing to do for \`${item.key}\`: ${item.coveredBy || "another PR"} already changed that line.` });
  if (!out.length) out.push({ tone: "ok", text: "Nothing to do. Go get breakfast." });
  return out;
}

const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// One honest, slightly cheerful sentence built only from the numbers below it.
export function headline(summary) {
  const t = summary.thisRun;
  const failed = (t.failed || []).length;
  const gateFailed = (t.gateFailed || []).length;
  const prs = [...t.fixed, ...(t.gateFailed || [])].filter((x) => x.prUrl).length;
  const bits = [`fixed ${count(t.fixed.length, "issue")}`];
  if (prs) bits.push(`left ${count(prs, "PR")} for your review`);
  if (t.needsHuman.length) bits.push(`flagged ${t.needsHuman.length} for you`);
  if (failed) bits.push(`failed on ${failed}`);
  const last = bits.pop();
  let line = `Good morning. While you slept the crew ${bits.length ? `${bits.join(", ")} and ${last}` : last}.`;
  if (gateFailed) line += ` But ${gateFailed === 1 ? "1 PR" : `${gateFailed} PRs`} failed SonarCloud's check, so don't merge ${gateFailed === 1 ? "it" : "them"} as is.`;
  const errors = (summary.problems || []).some((p) => p.level === "ERROR");
  const allFixedAndGateFailed = [...t.fixed, ...(t.gateFailed || [])];
  const hasDuplicates = allFixedAndGateFailed.some((x) => x.duplicateOf);
  if (!t.needsHuman.length && !failed && !errors && !gateFailed && !hasDuplicates) line += " Nothing broke.";
  const restarts = summary.shift?.resumeEvents || 0;
  if (restarts) line += ` Someone pulled the plug ${count(restarts, "time")}; the crew got back up and finished the job.`;
  return line;
}

export const prNumber = (url) => String(url).split("/").pop();

const ICON = { ok: "✅", bad: "⛔", warn: "⚠️", info: "🕒" };

// One short line per to-do, readable on a phone: "✅ Merge PR #6 · SonarCloud passed · <url>".
function chatLine(m) {
  if (!m.pr) return `${ICON[m.tone] || "•"} ${m.text.replaceAll("`", "")}`;
  const what = {
    ok: `Review and merge PR #${prNumber(m.pr)} · SonarCloud passed`,
    bad: `Do not merge PR #${prNumber(m.pr)} · SonarCloud failed`,
    warn: `Close PR #${prNumber(m.pr)} · same change as an earlier PR`,
    info: `Review PR #${prNumber(m.pr)} · SonarCloud not reported yet`,
  }[m.tone];
  return `${ICON[m.tone]} ${what} · ${m.pr}`;
}

// The message that waits in Slack or Discord: headline, to-do list, link to the full page.
export function chatMessage(summary, { dashboardUrl, reportFile } = {}) {
  const lines = [`🌅 Night Shift morning report · ${summary.target?.repo || "local repo"}`, headline(summary), "", "Your move:"];
  for (const m of yourMove(summary).slice(0, 8)) lines.push(chatLine(m));
  const problems = wentWrong(summary).filter((p) => p.tone !== "ok");
  if (problems.length) lines.push("", `What went wrong: ${problems.length} ${problems.length === 1 ? "item" : "items"} (all of them are on the page).`);
  if (dashboardUrl) lines.push("", `Full report: ${dashboardUrl}#${summary.runId}`);
  else if (reportFile) lines.push("", `Report file: ${reportFile}`);
  // Discord rejects messages over 2000 characters.
  const text = lines.join("\n");
  return text.length > 1900 ? `${text.slice(0, 1890)}\n…` : text;
}

// SonarCloud analyses every crew PR; the local tests can pass while that gate fails, so ask it.
async function fetchPrGates(state, runId, config) {
  const gates = {};
  if (config.run?.dryRun || !config.sonar?.token) return gates;
  const sonar = createSonarClient(config.sonar);
  for (const x of Object.values(state.completed || {})) {
    if (x.runId !== runId || !x.prUrl) continue;
    try {
      const data = await sonar.getQualityGate({ pullRequest: x.prUrl.split("/").pop() });
      gates[x.prUrl] = data?.projectStatus?.status || null;
    } catch {
      gates[x.prUrl] = null; // not analysed yet, or Sonar unreachable: the report says "not reported yet"
    }
  }
  return gates;
}

export async function writeMorningReport({ runsDir, runId, config, stateFile }) {
  const state = loadState(stateFile);
  const events = loadRunLog(runsDir, runId);
  const prGates = await fetchPrGates(state, runId, config);
  const summary = summarizeRun({ state, runId, config, events, prGates });
  const md = renderMorningReport(summary);
  const outPath = path.join(runsDir, `${runId}-morning-report.md`);
  const jsonPath = path.join(runsDir, `${runId}-summary.json`);
  fs.mkdirSync(runsDir, { recursive: true });
  fs.writeFileSync(outPath, md, "utf8");
  fs.writeFileSync(jsonPath, JSON.stringify(summary, null, 2), "utf8");

  if (config?.reportWebhookUrl && !config?.run?.dryRun) {
    // Headline, to-do list and a link to the dashboard (or the local file if there is no dashboard URL).
    const msg = chatMessage(summary, { dashboardUrl: config.reportDashboardUrl, reportFile: outPath });
    try {
      const res = await fetch(config.reportWebhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(10_000), // a hung webhook must not hold up the end of the shift
        body: JSON.stringify({ text: msg, content: msg }),
      });
      // Log only the status code: the response body and reason phrase come from a remote server and
      // could forge log lines (SonarCloud S5145 caught this on the first version).
      if (!res.ok) console.warn(`[REPORT_WEBHOOK] Webhook answered HTTP ${Number(res.status)}; report not delivered`);
    } catch (err) {
      console.warn(`[REPORT_WEBHOOK] Could not reach the webhook (${err?.name || "Error"}); report not delivered`);
    }
  }

  return { outPath, jsonPath, summary, md };
}

export function printReportToConsole(md) {
  console.log("\n" + md);
}
