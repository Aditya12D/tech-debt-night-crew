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

export function summarizeRun({ state, runId, config }) {
  const completed = Object.entries(state.completed || {}).map(([key, v]) => ({ key, ...v }));
  const fixed = completed.filter((x) => x.status === "fixed" || x.status === "dry-run-fixed");
  const needsHuman = completed.filter((x) => x.status === "needs-human");
  const failed = completed.filter((x) => x.status === "failed");
  const lastRunFixed = fixed.filter((x) => x.runId === runId);
  const lastRunNeedsHuman = needsHuman.filter((x) => x.runId === runId);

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
    activeJob: state.activeJob,
    stats: state.stats,
  };
}

export function renderMorningReport(summary) {
  const lines = [];
  lines.push(`# Night Shift Morning Report`);
  lines.push("");
  lines.push(`- Run: \`${summary.runId}\``);
  lines.push(`- Generated: ${summary.generatedAt}`);
  lines.push(`- Target: \`${summary.target.repo || "(local repo)"}\` (branch: \`${summary.target.branch}\`)`);
  if (summary.target.sonarProject) lines.push(`- SonarQube project: \`${summary.target.sonarProject}\``);
  lines.push("");

  lines.push(`## What happened while you slept`);
  lines.push("");
  lines.push(`- Fixed (total recorded): **${summary.totals.fixed}**`);
  lines.push(`- Needs human attention (total recorded): **${summary.totals.needsHuman}**`);
  lines.push(`- Failed: **${summary.totals.failed}**`);
  lines.push("");

  lines.push(`## Fixed in this run`);
  if (summary.thisRun.fixed.length === 0) {
    lines.push("");
    lines.push("- No issues were fully fixed in this run.");
  } else {
    lines.push("");
    for (const item of summary.thisRun.fixed) {
      const pr = item.prUrl ? ` — PR: ${item.prUrl}` : "";
      lines.push(`- \`${item.key}\`${pr}${item.title ? ` — ${item.title}` : ""}`);
    }
  }
  lines.push("");

  lines.push(`## Needs your attention`);
  if (summary.thisRun.needsHuman.length === 0) {
    lines.push("");
    lines.push("- Nothing flagged for human review in this run.");
  } else {
    lines.push("");
    for (const item of summary.thisRun.needsHuman) {
      lines.push(`- \`${item.key}\` — ${item.reason || "needs review"}`);
    }
  }
  lines.push("");

  lines.push(`## Honesty / limits`);
  lines.push("");
  lines.push("- Only safe, scoped SonarQube issues were attempted.");
  lines.push("- No changes were merged automatically; fixes are pushed as PRs/branches only after verification.");
  lines.push("- If a fix could not be verified, it was marked as needs-human and not published as a clean fix.");
  if (summary.activeJob) {
    lines.push(`- The run ended with an active job still recorded: \`${summary.activeJob.issueKey}\` at step \`${summary.activeJob.step}\` (this should resume on next start).`);
  }
  lines.push("");

  return lines.join("\n");
}

export function writeMorningReport({ runsDir, runId, config, stateFile }) {
  const state = loadState(stateFile);
  const summary = summarizeRun({ state, runId, config });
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
