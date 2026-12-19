import fs from "node:fs";
import path from "node:path";
import { loadState } from "./state.mjs";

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

export function summarizeRun({ state, runId, config, events = [] }) {
  const completed = Object.entries(state.completed || {}).map(([key, v]) => ({ key, ...v }));
  const fixed = completed.filter((x) => x.status === "fixed" || x.status === "dry-run-fixed");
  const needsHuman = completed.filter((x) => x.status === "needs-human");
  const failed = completed.filter((x) => x.status === "failed");
  const lastRunFixed = fixed.filter((x) => x.runId === runId);
  const lastRunNeedsHuman = needsHuman.filter((x) => x.runId === runId);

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
      failed: failed.length,
    },
    thisRun: {
      fixed: lastRunFixed,
      needsHuman: lastRunNeedsHuman,
    },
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
      pullThePlugProof: "runs/CRASH-RESUME-PROOF.md",
      demoVideo: "docs/night-shift-demo.mp4",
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
  lines.push(`- Run: \`${summary.runId}\``);
  lines.push(`- Generated: ${summary.generatedAt}`);
  lines.push(`- Target: \`${summary.target.repo || "(local repo)"}\` (branch: \`${summary.target.branch}\`)`);
  if (summary.target.sonarProject) lines.push(`- SonarQube project: \`${summary.target.sonarProject}\``);
  lines.push("");

  lines.push("## Shift summary");
  lines.push("");
  lines.push(`- On watch from **${s.startedAt || "unknown"}** to **${s.endedAt || "unknown"}** (${s.durationHours ?? 0} h).`);
  lines.push(`- Quality gate at the end of the shift: **${s.endGateStatus || "not observed"}**`);
  lines.push(`- Fixed (total recorded): **${summary.totals.fixed}**`);
  lines.push(`- Needs human attention (total recorded): **${summary.totals.needsHuman}**`);
  lines.push(`- Failed: **${summary.totals.failed}**`);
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
      lines.push(`- \`${item.key}\`${pr}${item.title ? ` - ${item.title}` : ""}`);
    }
  }
  lines.push("");

  lines.push("## Pull requests opened (never auto-merged)");
  if (!summary.evidence.prs.length) {
    lines.push("");
    lines.push("- No PR was opened in the recorded runs.");
  } else {
    lines.push("");
    for (const url of summary.evidence.prs) lines.push(`- ${url}`);
  }
  lines.push("");

  lines.push("## Needs your attention");
  if (summary.thisRun.needsHuman.length === 0) {
    lines.push("");
    lines.push("- Nothing flagged for human review in this run.");
  } else {
    lines.push("");
    for (const item of summary.thisRun.needsHuman) {
      lines.push(`- \`${item.key}\` - ${item.reason || "needs review"}`);
    }
  }
  lines.push("");

  lines.push("## Evidence");
  lines.push("");
  lines.push(`- Run log: \`${summary.evidence.log}\``);
  lines.push(`- Structured events: \`${summary.evidence.jsonl}\``);
  lines.push(`- Pull-the-plug proof: \`${summary.evidence.pullThePlugProof}\``);
  lines.push(`- Demo video: \`${summary.evidence.demoVideo}\``);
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

  return lines.join("\n");
}

export function writeMorningReport({ runsDir, runId, config, stateFile }) {
  const state = loadState(stateFile);
  const events = loadRunLog(runsDir, runId);
  const summary = summarizeRun({ state, runId, config, events });
  const md = renderMorningReport(summary);
  const outPath = path.join(runsDir, `${runId}-morning-report.md`);
  const jsonPath = path.join(runsDir, `${runId}-summary.json`);
  fs.mkdirSync(runsDir, { recursive: true });
  fs.writeFileSync(outPath, md, "utf8");
  fs.writeFileSync(jsonPath, JSON.stringify(summary, null, 2), "utf8");
  return { outPath, jsonPath, summary, md };
}

export function printReportToConsole(md) {
  console.log("\n" + md);
}
