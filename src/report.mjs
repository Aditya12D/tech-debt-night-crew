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

export function summarizeRun({ state, runId, config, events = [], prGates = {} }) {
  const completed = Object.entries(state.completed || {}).map(([key, v]) => ({ key, ...v }));
  const fixed = completed.filter((x) => x.status === "fixed" || x.status === "dry-run-fixed");
  const gateFailedRecords = completed.filter((x) => x.status === "gate-failed");
  const coveredRecords = completed.filter((x) => x.status === "covered");
  const needsHuman = completed.filter((x) => x.status === "needs-human");
  const failed = completed.filter((x) => x.status === "failed");

  // Compute effective gate for records and determine duplicateOf among this run's fixed + gateFailed items
  const enrichRecord = (x) => {
    const effectivePrGate = (x.prUrl && prGates[x.prUrl] !== null && prGates[x.prUrl] !== undefined)
      ? prGates[x.prUrl]
      : (x.prGate || null);
    return { ...x, prGate: effectivePrGate };
  };

  const allCompletedEnriched = completed.map(enrichRecord);
  const lastRunFixedRaw = fixed.filter((x) => x.runId === runId).map(enrichRecord);
  const lastRunGateFailedRaw = gateFailedRecords.filter((x) => x.runId === runId).map(enrichRecord);
  const lastRunCovered = coveredRecords.filter((x) => x.runId === runId).map(enrichRecord);
  const lastRunNeedsHuman = needsHuman.filter((x) => x.runId === runId);
  const lastRunFailed = failed.filter((x) => x.runId === runId);

  // A record with status "gate-failed", OR status "fixed" whose effective gate is "ERROR", goes in thisRun.gateFailed, and NOT in thisRun.fixed.
  const lastRunFixed = [];
  const lastRunGateFailed = [];
  for (const x of lastRunFixedRaw) {
    if (x.prGate === "ERROR") {
      lastRunGateFailed.push(x);
    } else {
      lastRunFixed.push(x);
    }
  }
  for (const x of lastRunGateFailedRaw) {
    lastRunGateFailed.push(x);
  }

  // Duplicates: among this run's fixed + gateFailed items, if two or more share the same non-empty patchId,
  // every item after the first (in the order they appear in state.completed) gets duplicateOf = the first item's prUrl.
  const runItemsOrder = [];
  for (const [key, v] of Object.entries(state.completed || {})) {
    if (v.runId === runId && (v.status === "fixed" || v.status === "dry-run-fixed" || v.status === "gate-failed")) {
      runItemsOrder.push(key);
    }
  }

  const patchIdToFirstPrUrl = new Map();
  const duplicateMap = new Map();

  for (const key of runItemsOrder) {
    const item = allCompletedEnriched.find((x) => x.key === key);
    if (!item) continue;
    const isThisRunFixedOrGateFailed = lastRunFixed.some((x) => x.key === key) || lastRunGateFailed.some((x) => x.key === key);
    if (!isThisRunFixedOrGateFailed) continue;

    const pid = item.patchId;
    if (pid && typeof pid === "string" && pid.trim() !== "") {
      if (!patchIdToFirstPrUrl.has(pid)) {
        if (item.prUrl) {
          patchIdToFirstPrUrl.set(pid, item.prUrl);
        }
      } else {
        const firstPr = patchIdToFirstPrUrl.get(pid);
        if (firstPr && item.prUrl && item.prUrl !== firstPr) {
          duplicateMap.set(item.key, firstPr);
        }
      }
    }
  }

  const applyDuplicate = (item) => {
    if (duplicateMap.has(item.key)) {
      return { ...item, duplicateOf: duplicateMap.get(item.key) };
    }
    return item;
  };

  const finalLastRunFixed = lastRunFixed.map(applyDuplicate);
  const finalLastRunGateFailed = lastRunGateFailed.map(applyDuplicate);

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

  const allFixedCount = fixed.filter((x) => {
    const eff = (x.prUrl && prGates[x.prUrl] !== null && prGates[x.prUrl] !== undefined) ? prGates[x.prUrl] : (x.prGate || null);
    return eff !== "ERROR";
  }).length;
  const allGateFailedCount = gateFailedRecords.length + fixed.filter((x) => {
    const eff = (x.prUrl && prGates[x.prUrl] !== null && prGates[x.prUrl] !== undefined) ? prGates[x.prUrl] : (x.prGate || null);
    return eff === "ERROR";
  }).length;
  const allFailedCount = failed.length + allGateFailedCount;

  return {
    runId,
    generatedAt: new Date().toISOString(),
    target: {
      repo: `${config.targetRepoOwner}/${config.targetRepoName}`.replace(/^\//, ""),
      branch: config.targetDefaultBranch,
      sonarProject: config.sonar.projectKey,
    },
    totals: {
      fixed: allFixedCount,
      needsHuman: needsHuman.length,
      failed: allFailedCount,
      covered: coveredRecords.length,
    },
    thisRun: {
      fixed: finalLastRunFixed,
      gateFailed: finalLastRunGateFailed,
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
  const problems = summary.problems || [];
  const gateFailedItems = t.gateFailed || [];
  const allFixedAndGateFailed = [...t.fixed, ...gateFailedItems];
  const hasDuplicates = allFixedAndGateFailed.some((x) => x.duplicateOf);
  if (!problems.length && !gateFailedItems.length && !hasDuplicates) lines.push("- Nothing. Suspicious, but true: the log has no warnings or errors.");
  for (const p of problems) lines.push(`- ${p.count}x ${p.level} [${p.agent}] ${p.msg}`);
  for (const x of gateFailedItems) {
    lines.push(`- SonarCloud's quality gate failed on ${x.prUrl}: local tests passed, but the fix did not satisfy Sonar.`);
  }
  for (const x of allFixedAndGateFailed) {
    if (x.duplicateOf) {
      lines.push(`- ${x.prUrl} carries the same change as ${x.duplicateOf}.`);
    }
  }
  lines.push("");

  lines.push("## Your move");
  lines.push("");
  const reviewPrs = t.fixed.map((x) => x.prUrl).filter(Boolean);
  for (const x of t.fixed.filter((f) => f.prUrl)) {
    if (x.duplicateOf) {
      lines.push(`- Close ${x.prUrl}: it is the same change as ${x.duplicateOf}.`);
    } else if (x.prGate === "OK") {
      lines.push(`- Review and merge ${x.prUrl} (SonarCloud check passed; the crew never merges its own work).`);
    } else {
      lines.push(`- Review ${x.prUrl} (SonarCloud check not reported yet; the crew never merges its own work).`);
    }
  }
  for (const x of gateFailedItems) {
    if (x.prUrl) {
      lines.push(`- Do not merge ${x.prUrl}: its SonarCloud check failed. Fix it by hand or close it.`);
    }
  }
  for (const item of t.needsHuman) lines.push(`- Needs a human: \`${item.key}\` - ${item.reason || "needs review"}`);
  for (const item of t.failed || []) lines.push(`- Failed: \`${item.key}\` - ${item.reason || "see the run log"}`);
  for (const item of t.covered || []) lines.push(`- Nothing to do for \`${item.key}\`: ${item.coveredBy || "another PR"} already changed that line.`);
  const hasAnyPrsOrProblems = reviewPrs.length || gateFailedItems.length || t.needsHuman.length || (t.failed || []).length || (t.covered || []).length;
  if (!hasAnyPrsOrProblems) lines.push("- Nothing to do. Go get breakfast.");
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

const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// One honest, slightly cheerful sentence built only from the numbers below it.
export function headline(summary) {
  const t = summary.thisRun;
  const failed = (t.failed || []).length;
  const gateFailed = (t.gateFailed || []).length;
  const prs = t.fixed.filter((x) => x.prUrl).length;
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
    const headlineText = headline(summary);
    const msg = `${headlineText} Report file: ${outPath}`;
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
