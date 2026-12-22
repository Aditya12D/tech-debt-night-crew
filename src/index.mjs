#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { loadConfig, assertRunnableConfig } from "./config.mjs";
import { createLogger, makeRunId } from "./log.mjs";
import { loadState, saveState, newJob, isDone, stepJob, failJob, markIssue, clearActiveJob, findCoveringFix } from "./state.mjs";
import { createSonarClient, isSafeIssue, normalizeIssue } from "./sonar.mjs";
import { createCrew, readOmegaCheckpoint, clearOmegaCheckpoint } from "./crew.mjs";
import { writeMorningReport, printReportToConsole } from "./report.mjs";
import { writeDashboard } from "./dashboard.mjs";

const HELP = `
Tech-Debt Night Crew (Night Shift hackathon)

Usage:
  node src/index.mjs run [--dry-run]     Run the overnight crew (resumes if a job was interrupted)
  node src/index.mjs resume [--dry-run]   Alias for run (explicit resume)
  node src/index.mjs report [--run <id>]  Generate/print the morning report for the latest (or given) run
  node src/index.mjs dashboard [--out <file>] [--files-base <url>]
                                          Build the one-page morning dashboard from every shift in runs/
  node src/index.mjs status               Show current state
  node src/index.mjs --help

Environment: see .env.example
`;

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] || "run";
  const dryRunOverride = args.includes("--dry-run") ? true : undefined;
  const runIdArg = getArg(args, "--run");

  if (cmd === "--help" || cmd === "-h" || cmd === "help") {
    console.log(HELP);
    return;
  }

  if (cmd === "dashboard") {
    // Needs only runs/, no tokens: GitHub Pages builds it in CI.
    const out = path.resolve(getArg(args, "--out") || "runs/dashboard.html");
    const { outFile, shifts } = writeDashboard({
      runsDir: path.resolve("runs"),
      outFile: out,
      filesBase: getArg(args, "--files-base") ?? defaultFilesBase(out),
      dashboardUrl: process.env.REPORT_DASHBOARD_URL || "",
    });
    console.log(`Dashboard with ${shifts} shifts written to ${outFile}`);
    return;
  }

  const config = loadConfig({ dryRunOverride });
  fs.mkdirSync(config.paths.stateDir, { recursive: true });
  fs.mkdirSync(config.paths.runsDir, { recursive: true });

  if (cmd === "status") {
    const state = loadState(config.paths.stateFile);
    console.log(JSON.stringify({ activeJob: state.activeJob, stats: state.stats, lastRunId: state.lastRunId, completedCount: Object.keys(state.completed).length }, null, 2));
    return;
  }

  if (cmd === "report") {
    const state = loadState(config.paths.stateFile);
    const runId = runIdArg || state.lastRunId;
    if (!runId) {
      console.error("No run found. Run the crew first.");
      process.exit(1);
    }
    const { outPath, jsonPath, md } = await writeMorningReport({ runsDir: config.paths.runsDir, runId, config, stateFile: config.paths.stateFile });
    printReportToConsole(md);
    console.log(`\nReport written to:\n- ${outPath}\n- ${jsonPath}`);
    return;
  }

  if (cmd === "run" || cmd === "resume") {
    await runCrew(config);
    return;
  }

  console.error(`Unknown command: ${cmd}`);
  console.log(HELP);
  process.exit(1);
}

async function runCrew(config) {
  assertRunnableConfig(config);

  const state = loadState(config.paths.stateFile);
  // A restart inside an unfinished shift keeps its run id and deadline, so the night
  // stays one log and the shift is not silently stretched by every restart.
  const shift = state.shift && state.shift.dryRun === config.run.dryRun && Date.parse(state.shift.deadline) > Date.now()
    ? state.shift
    : null;
  const runId = shift?.runId || state.activeJob?.runId || makeRunId();
  const deadline = shift ? Date.parse(shift.deadline) : Date.now() + config.run.hours * 60 * 60 * 1000;
  const logger = createLogger({ runId, runsDir: config.paths.runsDir });
  const stateRef = { state: { ...state, lastRunId: runId, shift: { runId, deadline: new Date(deadline).toISOString(), dryRun: config.run.dryRun } } };
  stateRef.state.stats.runs = (stateRef.state.stats.runs || 0) + (shift || state.activeJob ? 0 : 1);
  saveState(config.paths.stateFile, stateRef.state);

  logger.info("system", "Night Shift starting", {
    runId,
    dryRun: config.run.dryRun,
    targetRepoPath: config.targetRepoPath,
    sonarProject: config.sonar.projectKey,
    runHours: config.run.hours,
    maxIssuesPerRun: config.run.maxIssuesPerRun,
  });
  logger.info("system", "Tip: to simulate pull-the-plug, kill this process mid-job and run the same command again.", {});
  if (shift) logger.warn("system", "Resuming interrupted shift", { runId, deadline: shift.deadline });

  // Recovery: if there is an active job, resume it first.
  if (stateRef.state.activeJob) {
    logger.warn("system", "Found interrupted active job; resuming", {
      issueKey: stateRef.state.activeJob.issueKey,
      step: stateRef.state.activeJob.step,
      branch: stateRef.state.activeJob.branch,
    });
    await processOneIssue({ config, logger, stateRef, runId, resume: true });
  }

  let attempted = 0;
  const attemptedThisRun = new Set(Object.keys(stateRef.state.completed || {}));

  while (Date.now() < deadline && attempted < config.run.maxIssuesPerRun) {
    // Reload state from disk so external/manual edits and completed jobs are seen.
    stateRef.state = loadState(config.paths.stateFile);
    stateRef.state.lastRunId = runId;

    const next = await pickNextIssue({ config, logger, stateRef, attemptedThisRun });
    if (!next) {
      logger.info("scout", "No safe actionable SonarQube issues found right now.", {
        remainingMs: deadline - Date.now(),
      });
      // Sleep a bit then poll again (keeps the run alive for the 6h proof).
      await sleep(Math.min(config.run.pollIntervalSeconds, 300) * 1000);
      continue;
    }

    const { issue, safeReason } = next;
    logger.info("scout", "Selected next issue", { issue: formatIssue(issue), safeReason });

    // Create job and persist BEFORE doing work.
    stateRef.state.activeJob = newJob({ runId, issue });
    stateRef.state.activeJob = stepJob(stateRef.state.activeJob, "QUEUED", "Queued by scout");
    saveState(config.paths.stateFile, stateRef.state);

    attempted += 1;
    attemptedThisRun.add(issue.key);
    await processOneIssue({ config, logger, stateRef, runId, resume: false });

    // Small pause between issues.
    await sleep(2000);
  }

  logger.info("system", "Night Shift finished (time/limit reached)", {
    runId,
    attempted,
    deadlineReached: Date.now() >= deadline,
  });
  saveState(config.paths.stateFile, { ...loadState(config.paths.stateFile), shift: null });

  const { outPath, jsonPath, md } = await writeMorningReport({
    runsDir: config.paths.runsDir,
    runId,
    config,
    stateFile: config.paths.stateFile,
  });
  logger.info("reporter", "Morning report written", { outPath, jsonPath });
  try {
    const out = path.join(config.paths.runsDir, "dashboard.html");
    writeDashboard({ runsDir: config.paths.runsDir, outFile: out, filesBase: "../", dashboardUrl: config.reportDashboardUrl });
    logger.info("reporter", "Morning dashboard written", { outFile: out });
  } catch (err) {
    // The Markdown report is already on disk; a broken dashboard must not end the shift with an error.
    logger.warn("reporter", "Could not write the morning dashboard", { error: String(err?.message || err) });
  }
  printReportToConsole(md);

  // Also emit a final console line that is easy to grep in demo.
  console.log(`\n[NIGHTSHIFT] runId=${runId} log=${path.join(config.paths.runsDir, runId + ".log")}`);
}

async function processOneIssue({ config, logger, stateRef, runId, resume }) {
  const job = stateRef.state.activeJob;
  if (!job) return;
  const issue = job.issue;

  const { runner, workflow } = createCrew({ config, logger, stateRef });
  const omegaInput = {
    runId,
    issue,
    job,
    config,
  };

  try {
    let result;
    const saved = readOmegaCheckpoint(config.paths.stateDir);

    if (resume && saved?.checkpoint) {
      logger.info("omega", "Resuming Omega workflow from saved checkpoint", {
        workflowRunId: saved.workflowRunId,
        phase: saved.checkpoint.phase,
        superstep: saved.checkpoint.superstep,
        next: saved.checkpoint.nextNodeIds,
        completed: saved.checkpoint.completedNodeIds,
      });
      // Resume with the checkpoint. The workflow definition must match.
      result = await runner.resume(workflow, { input: omegaInput }, { checkpoint: saved.checkpoint });
    } else {
      // Fresh run. Clear any stale checkpoint from a previous completed job.
      clearOmegaCheckpoint(config.paths.stateDir);
      logger.info("omega", "Starting Omega workflow for issue", { issueKey: issue.key, branch: job.branch });
      result = await runner.run(workflow, { input: omegaInput });
    }

    logger.info("omega", "Workflow finished", {
      issueKey: issue.key,
      status: result?.status,
      runId: result?.runId,
    });

    // If the workflow completed but our state still shows an active job (shouldn't happen),
    // mark it as needs-human to avoid looping forever.
    const fresh = loadState(config.paths.stateFile);
    if (fresh.activeJob && fresh.activeJob.issueKey === issue.key) {
      logger.warn("system", "Active job still present after workflow finished; marking needs-human", { issueKey: issue.key });
      fresh.activeJob = stepJob(fresh.activeJob, "NEEDS_HUMAN", "Workflow ended without clearing job", { error: "inconsistent terminal state" });
      markIssueInPlace(fresh, issue.key, { status: "needs-human", runId, reason: "workflow ended inconsistently", resolvedAt: new Date().toISOString() });
      fresh.stats.needsHuman = (fresh.stats.needsHuman || 0) + 1;
      fresh.activeJob = null;
      saveState(config.paths.stateFile, fresh);
      stateRef.state = fresh;
    } else {
      stateRef.state = fresh;
    }

    // clear checkpoint after a clean finish for this issue
    clearOmegaCheckpoint(config.paths.stateDir);
  } catch (err) {
    logger.error("system", "Issue processing failed", { issueKey: issue.key, error: String(err?.stack || err) });
    // Mark as needs-human (safe default) and continue with next issue.
    const fresh = loadState(config.paths.stateFile);
    if (fresh.activeJob && fresh.activeJob.issueKey === issue.key) {
      const failed = failJob(fresh.activeJob, err, "FAILED");
      fresh.completed[issue.key] = {
        status: "needs-human",
        runId,
        reason: String(err?.message || err),
        resolvedAt: new Date().toISOString(),
      };
      fresh.stats.needsHuman = (fresh.stats.needsHuman || 0) + 1;
      fresh.activeJob = null;
      fresh.lastRunId = runId;
      // keep the omega checkpoint? no - it may be poisoned; safer to clear and move on
      clearOmegaCheckpoint(config.paths.stateDir);
      saveState(config.paths.stateFile, { ...fresh, activeJob: null });
      stateRef.state = loadState(config.paths.stateFile);
    }
    logger.warn("system", "Marked issue as needs-human and continuing", { issueKey: issue.key });
  }
}

async function pickNextIssue({ config, logger, stateRef, attemptedThisRun = new Set() }) {
  if (config.run.dryRun && (!config.sonar.token || !config.sonar.projectKey || !config.sonar.organization)) {
    const sample = {
      key: "DRYRUN-SAMPLE-1",
      rule: "javascript:S1481",
      severity: "MINOR",
      type: "CODE_SMELL",
      message: "Remove this unused local variable 'unusedValue'.",
      component: `${config.sonar.projectKey || "demo"}:src/example.js`,
      line: 12,
      status: "OPEN",
    };
    if (stateRef.state.completed[sample.key] || attemptedThisRun.has(sample.key)) return null;
    logger.warn("scout", "DRY_RUN without SonarQube creds: using a sample issue for demo.", {});
    return { issue: normalizeIssue(sample), safeReason: "dry-run sample" };
  }

  const sonar = createSonarClient(config.sonar);
  logger.info("scout", "Fetching SonarQube issues", { project: config.sonar.projectKey, host: config.sonar.host });

  let data;
  try {
    data = await sonar.getOpenIssues({ page: 1, pageSize: 100 });
  } catch (err) {
    logger.error("scout", "Failed to fetch SonarQube issues", { error: String(err?.message || err) });
    return null;
  }

  const issues = data.issues || [];
  logger.info("scout", "SonarQube issues fetched", { count: issues.length, total: data.total });

  for (const raw of issues) {
    const issue = normalizeIssue(raw);
    issue.url = sonar.issueUrl(issue.key);
    if (isDone(stateRef.state, issue.key, { dryRun: config.run.dryRun })) continue;
    const safe = isSafeIssue(raw);
    if (!safe.safe) {
      logger.info("scout", "Skipping issue (not safe/eligible)", { issueKey: issue.key, rule: issue.rule, reason: safe.reason });
      continue;
    }
    const cover = findCoveringFix(stateRef.state, issue);
    if (cover) {
      // An open crew PR already rewrote this line (a real run made three PRs from one fix).
      // Sonar still shows the issue until that PR merges; asking Tirion again only makes a duplicate.
      logger.info("scout", "Skipping issue: an earlier crew PR already changed this line", { issueKey: issue.key, coveredBy: cover.prUrl, coveredIssue: cover.key });
      stateRef.state.completed[issue.key] = {
        status: "covered", runId: stateRef.state.lastRunId, coveredBy: cover.prUrl, coveredIssue: cover.key,
        reason: `line ${issue.line} of ${issue.filePath} was already changed by ${cover.prUrl || cover.key}`,
        resolvedAt: new Date().toISOString(),
      };
      stateRef.state.stats.covered = (stateRef.state.stats.covered || 0) + 1;
      saveState(config.paths.stateFile, stateRef.state);
      continue;
    }
    return { issue, safeReason: safe.reason };
  }

  // No safe issues. Log the gate for the report.
  try {
    const gate = await sonar.getQualityGate();
    logger.info("scout", "Quality gate status", { status: gate?.projectStatus?.status });
  } catch { /* ignore */ }

  return null;
}

function formatIssue(issue) {
  return {
    key: issue.key,
    rule: issue.rule,
    severity: issue.severity,
    type: issue.type,
    filePath: issue.filePath,
    line: issue.line,
    message: issue.message,
  };
}

function markIssueInPlace(state, key, record) {
  state.completed[key] = record;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// Evidence paths start at the repo root ("runs/..."): link them on GitHub in CI, else relative to the page.
function defaultFilesBase(outFile) {
  const repo = process.env.GITHUB_REPOSITORY;
  if (repo) return `https://github.com/${repo}/blob/${process.env.GITHUB_SHA || "main"}/`;
  return path.relative(path.dirname(outFile), path.resolve(".")).replaceAll("\\", "/") + "/";
}

function getArg(args, name) {
  const i = args.indexOf(name);
  if (i === -1) return null;
  return args[i + 1] || null;
}

main().catch((err) => {
  console.error(err?.stack || err);
  process.exit(1);
});
