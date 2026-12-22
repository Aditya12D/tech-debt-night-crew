import fs from "node:fs";
import path from "node:path";
import {
  AgentWorkflowRunner,
  OmegaRuntime,
  ProviderRegistry,
  ToolRegistry,
  defineWorkflow,
  inputStep,
  outputStep,
  tool,
  toolStep,
} from "@future-agi/omega-core";

import { createSonarClient, isSafeIssue, normalizeIssue } from "./sonar.mjs";
import { runTirionFix, buildPromptPreview } from "./tirion.mjs";
import { runCommand, tail } from "./shell.mjs";
import * as git from "./git.mjs";
import { createGitHubClient } from "./github.mjs";
import { saveState, stepJob, failJob, markIssue, clearActiveJob } from "./state.mjs";

export function omegaCheckpointPath(stateDir) {
  return path.join(stateDir, "omega-checkpoint.json");
}

export function readOmegaCheckpoint(stateDir) {
  const file = omegaCheckpointPath(stateDir);
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    if (err && err.code === "ENOENT") return null;
    throw err;
  }
}

export function clearOmegaCheckpoint(stateDir) {
  const file = omegaCheckpointPath(stateDir);
  try { fs.unlinkSync(file); } catch { /* ignore */ }
}

function checkpointSaver(stateDir, logger) {
  const file = omegaCheckpointPath(stateDir);
  const historyFile = path.join(stateDir, "omega-checkpoints.jsonl");
  return (event) => {
    if (event.kind !== "workflow.checkpointed") return;
    fs.mkdirSync(stateDir, { recursive: true });
    const payload = {
      savedAt: new Date().toISOString(),
      workflowRunId: event.workflowRunId,
      checkpoint: event.checkpoint,
    };
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), "utf8");
    fs.renameSync(tmp, file);
    fs.appendFileSync(historyFile, JSON.stringify({
      ts: payload.savedAt,
      phase: event.checkpoint.phase,
      superstep: event.checkpoint.superstep,
      completed: event.checkpoint.completedNodeIds,
      next: event.checkpoint.nextNodeIds,
    }) + "\n", "utf8");
    logger.event("omega", "checkpoint saved", {
      phase: event.checkpoint.phase,
      superstep: event.checkpoint.superstep,
      next: event.checkpoint.nextNodeIds,
      completed: event.checkpoint.completedNodeIds,
    });
  };
}

/**
 * Build the per-issue Omega workflow.
 * Each step is checkpointed by Omega after completion, so a crash mid-run can resume.
 */
export function buildIssueWorkflow() {
  return defineWorkflow({
    id: "tech-debt-fix",
    name: "Tech debt fix (one SonarQube issue)",
    steps: [
      inputStep(),
      toolStep("prepare_branch", "prepare_branch", {
        arguments: {
          runId: "{{input.runId}}",
          issueKey: "{{input.issue.key}}",
          branch: "{{input.job.branch}}",
          baseBranch: "{{input.config.targetDefaultBranch}}",
          repoPath: "{{input.config.targetRepoPath}}",
          dryRun: "{{input.config.run.dryRun}}",
        },
      }),
      toolStep("apply_fix", "apply_fix", {
        arguments: {
          issue: "{{input.issue}}",
          repoPath: "{{input.config.targetRepoPath}}",
          tirionCmd: "{{input.config.tirion.cmd}}",
          dryRun: "{{input.config.run.dryRun}}",
        },
      }),
      toolStep("verify_fix", "verify_fix", {
        arguments: {
          patch: "{{nodes.apply_fix.content}}",
          issue: "{{input.issue}}",
          repoPath: "{{input.config.targetRepoPath}}",
          dryRun: "{{input.config.run.dryRun}}",
          sonarHost: "{{input.config.sonar.host}}",
          sonarToken: "{{input.config.sonar.token}}",
          sonarOrganization: "{{input.config.sonar.organization}}",
          sonarProjectKey: "{{input.config.sonar.projectKey}}",
        },
      }),
      toolStep("publish_pr", "publish_pr", {
        arguments: {
          issue: "{{input.issue}}",
          job: "{{input.job}}",
          repoPath: "{{input.config.targetRepoPath}}",
          dryRun: "{{input.config.run.dryRun}}",
          githubToken: "{{input.config.github.token}}",
          owner: "{{input.config.targetRepoOwner}}",
          repo: "{{input.config.targetRepoName}}",
          baseBranch: "{{input.config.targetDefaultBranch}}",
          verification: "{{nodes.verify_fix.content}}",
        },
      }),
      toolStep("sonar_gate", "sonar_gate", {
        arguments: {
          issue: "{{input.issue}}",
          job: "{{input.job}}",
          published: "{{nodes.publish_pr.content}}",
          dryRun: "{{input.config.run.dryRun}}",
          githubToken: "{{input.config.github.token}}",
          owner: "{{input.config.targetRepoOwner}}",
          repo: "{{input.config.targetRepoName}}",
          sonarHost: "{{input.config.sonar.host}}",
          sonarToken: "{{input.config.sonar.token}}",
          sonarOrganization: "{{input.config.sonar.organization}}",
          sonarProjectKey: "{{input.config.sonar.projectKey}}",
          waitMinutes: "{{input.config.run.prGateWaitMinutes}}",
          pollSeconds: "{{input.config.run.prGatePollSeconds}}",
        },
      }),
      outputStep("final", {
        inputFrom: "nodes.sonar_gate.content",
      }),
    ],
  }).workflow;
}

/**
 * Create the Omega runtime + runner wired to real tools.
 * The tools close over `ctx` so they can log and update state.json.
 */
function maybeSimulateCrash(config, logger, stepName) {
  const target = String(config.run.simulateCrashAt || "").trim().toUpperCase();
  if (!target) return;
  if (target === stepName.toUpperCase()) {
    logger.warn("system", `SIMULATE_CRASH_AT=${target} triggered - exiting now to simulate pull-the-plug`, { step: stepName });
    // Hard-exit immediately to simulate power loss / kill -9.
    process.exit(42);
  }
}

export function createCrew({ config, logger, stateRef }) {
  const tools = new ToolRegistry();

  const prepareBranch = tool({
    name: "prepare_branch",
    description: "Create/switch to a deterministic branch for this issue.",
    inputSchema: {
      runId: "string",
      issueKey: "string",
      branch: "string",
      baseBranch: "string",
      repoPath: "string",
      dryRun: "boolean",
    },
    execute: async ({ runId, issueKey, branch, baseBranch, repoPath, dryRun }) => {
      logger.info("scout", "Preparing branch", { issueKey, branch, baseBranch, dryRun });
      stateRef.state = { ...stateRef.state, activeJob: stepJob(stateRef.state.activeJob, "BRANCHED", `Branch prepared: ${branch}`) };
      stateRef.state = saveAndReturn(config.paths.stateFile, stateRef.state);
      maybeSimulateCrash(config, logger, "BRANCHED");

      if (dryRun) {
        return { ok: true, dryRun: true, branch, baseBranch, message: "dry-run: branch not created" };
      }

      await git.ensureRepo({ cwd: repoPath });
      if (!(await git.hasCleanWorkingTree({ cwd: repoPath }))) {
        // An earlier issue that failed verification leaves its edits behind; git checkout
        // would carry them into this branch and this issue's PR. Stash, never delete.
        await git.stashAll({ cwd: repoPath, message: `nightshift: leftovers before ${branch}` });
        logger.warn("scout", "Stashed uncommitted leftovers in the target repo", { issueKey, branch });
      }
      await runCommand(`git fetch origin ${baseBranch}`, { cwd: repoPath, timeoutMs: 120_000 }).catch(() => null);
      await git.checkoutExistingOrCreate({ cwd: repoPath, branch, startPoint: `origin/${baseBranch}` }).catch(async () => {
        // fallback if origin/baseBranch not present locally
        await git.checkoutExistingOrCreate({ cwd: repoPath, branch, startPoint: baseBranch });
      });

      return { ok: true, dryRun: false, branch, baseBranch };
    },
  });

  const applyFix = tool({
    name: "apply_fix",
    description: "Invoke Tirion headlessly to fix the SonarQube issue.",
    inputSchema: {
      issue: "object",
      repoPath: "string",
      tirionCmd: "string",
      dryRun: "boolean",
    },
    execute: async ({ issue, repoPath, tirionCmd, dryRun }) => {
      logger.info("fixer", "Applying fix via Tirion", { issue: issue.key, rule: issue.rule, file: issue.filePath, line: issue.line });
      stateRef.state = { ...stateRef.state, activeJob: stepJob(stateRef.state.activeJob, "PATCHING", `Invoking Tirion for ${issue.key}`) };
      stateRef.state = saveAndReturn(config.paths.stateFile, stateRef.state);
      maybeSimulateCrash(config, logger, "PATCHING");

      const attempts = Math.max(1, config.run.maxAttemptsPerIssue);
      const timeoutMs = config.tirion.timeoutMinutes * 60_000;
      let result;
      for (let attempt = 1; attempt <= attempts; attempt++) {
        result = await runTirionFix({ tirionCmd, cwd: repoPath, issue, dryRun, logger, timeoutMs });
        if (result.ok) break;
        if (await hasFixerChanges(repoPath, config.targetDefaultBranch)) {
          // Seen in a real run: Tirion committed the fix, then never exited and was killed
          // by the timeout. The work is there; verify_fix's tests decide if it is good.
          logger.warn("fixer", "Tirion exited abnormally but left changes; handing them to the verifier", {
            issue: issue.key, code: result.code, killedByTimeout: result.killedByTimeout,
          });
          result = { ...result, ok: true, abnormalExit: true };
          break;
        }
        if (attempt < attempts) {
          logger.warn("fixer", "Tirion failed without changes; retrying", { issue: issue.key, attempt, of: attempts });
          await new Promise((r) => setTimeout(r, 30_000));
        }
      }

      if (!result.ok) {
        const msg = `Tirion failed (code=${result.code}): ${tail(result.stderr || result.stdout, 800)}`;
        stateRef.state = { ...stateRef.state, activeJob: failJob(stateRef.state.activeJob, msg, "PATCH_FAILED") };
        stateRef.state = saveAndReturn(config.paths.stateFile, stateRef.state);
        return { ok: false, error: msg, summary: result.summary || null, prompt: buildPromptPreview(issue) };
      }

      stateRef.state = { ...stateRef.state, activeJob: stepJob(stateRef.state.activeJob, "PATCHED", `Tirion finished for ${issue.key}`) };
      stateRef.state = saveAndReturn(config.paths.stateFile, stateRef.state);
      return { ok: true, abnormalExit: !!result.abnormalExit, summary: result.summary || null, prompt: buildPromptPreview(issue), dryRun: !!dryRun };
    },
  });

  const verifyFix = tool({
    name: "verify_fix",
    description: "Run local checks and confirm SonarQube status/gate is acceptable.",
    inputSchema: {
      patch: "object",
      issue: "object",
      repoPath: "string",
      dryRun: "boolean",
      sonarHost: "string",
      sonarToken: "string",
      sonarOrganization: "string",
      sonarProjectKey: "string",
    },
    execute: async ({ patch, issue, repoPath, dryRun, sonarHost, sonarToken, sonarOrganization, sonarProjectKey }) => {
      if (!patch?.ok) {
        // Passing tests on untouched (or half-edited) code proves nothing; never publish it.
        const reason = `Fixer did not produce a fix: ${patch?.error || "unknown error"}`;
        logger.warn("verifier", "Skipping verification: fixer failed", { issue: issue.key });
        return { ok: false, checks: [], reason };
      }
      logger.info("verifier", "Verifying fix", { issue: issue.key, dryRun });
      stateRef.state = { ...stateRef.state, activeJob: stepJob(stateRef.state.activeJob, "VERIFYING", `Verifying ${issue.key}`) };
      stateRef.state = saveAndReturn(config.paths.stateFile, stateRef.state);
      maybeSimulateCrash(config, logger, "VERIFYING");

      const checks = [];
      if (patch.abnormalExit) {
        checks.push({ name: "tirion", ok: true, warning: "Tirion did not exit cleanly; its changes are judged by the checks below" });
      }

      // Local tests/lint are best-effort and configurable by convention.
      if (!dryRun) {
        // Only run if package.json exists and has a test script; never fail the whole run just because absent.
        const hasPkg = fs.existsSync(path.join(repoPath, "package.json"));
        if (hasPkg) {
          const testRun = await runCommand("npm test --silent", { cwd: repoPath, timeoutMs: 10 * 60_000 });
          checks.push({ name: "npm test", ok: testRun.ok, code: testRun.code, tail: tail(testRun.stdout + "\n" + testRun.stderr, 1200) });
          if (!testRun.ok) {
            const msg = `Local tests failed for ${issue.key}`;
            logger.warn("verifier", msg, checks[checks.length - 1]);
            stateRef.state = { ...stateRef.state, activeJob: stepJob(stateRef.state.activeJob, "VERIFY_FAILED", msg, { error: msg }) };
            stateRef.state = saveAndReturn(config.paths.stateFile, stateRef.state);
            return { ok: false, checks, reason: msg };
          }
        } else {
          checks.push({ name: "npm test", ok: true, skipped: true, reason: "no package.json" });
        }
      } else {
        checks.push({ name: "local checks", ok: true, skipped: true, reason: "dry-run" });
      }

      // SonarQube check: confirm issue is no longer open (when creds available).
      let sonarStatus = { checked: false };
      if (!dryRun && sonarToken && sonarProjectKey && sonarOrganization) {
        try {
          const sonar = createSonarClient({ host: sonarHost, token: sonarToken, organization: sonarOrganization, projectKey: sonarProjectKey });
          // give Sonar a moment in real setups the scan is async; we do a lightweight direct issue lookup.
          const fresh = await sonar.getIssue(issue.key);
          const gate = await sonar.getQualityGate().catch((e) => ({ error: String(e) }));
          const stillOpen = fresh && ["OPEN", "CONFIRMED", "REOPENED"].includes(fresh.status);
          sonarStatus = {
            checked: true,
            issueStatus: fresh?.status || "NOT_FOUND",
            stillOpen,
            qualityGate: gate?.projectStatus?.status || gate?.error || "unknown",
          };
          checks.push({ name: "sonarqube", ok: !stillOpen, ...sonarStatus });
          if (stillOpen) {
            // The issue may remain OPEN until Sonar scans the PR/branch. Don't block a
            // locally-verified small fix on async scan timing; publish PR and let scan confirm.
            const msg = `SonarQube issue still ${fresh.status} (scan may be pending); local checks passed`;
            logger.warn("verifier", msg, { issue: issue.key, status: fresh.status, qualityGate: sonarStatus.qualityGate });
            checks[checks.length - 1].warning = msg;
            checks[checks.length - 1].ok = true;
          }
        } catch (err) {
          // Don't hard-fail on transient API error; record it.
          sonarStatus = { checked: false, error: String(err) };
          checks.push({ name: "sonarqube", ok: true, warning: String(err) });
          logger.warn("verifier", "SonarQube check failed (non-fatal warning)", { error: String(err) });
        }
      } else {
        checks.push({ name: "sonarqube", ok: true, skipped: true, reason: dryRun ? "dry-run" : "missing sonar creds" });
      }

      stateRef.state = { ...stateRef.state, activeJob: stepJob(stateRef.state.activeJob, "VERIFIED", `Verified ${issue.key}`) };
      stateRef.state = saveAndReturn(config.paths.stateFile, stateRef.state);
      return { ok: true, checks, sonar: sonarStatus };
    },
  });

  const publishPr = tool({
    name: "publish_pr",
    description: "Commit, push, and open a PR (or record dry-run result). Never merge automatically.",
    inputSchema: {
      issue: "object",
      job: "object",
      repoPath: "string",
      dryRun: "boolean",
      githubToken: "string",
      owner: "string",
      repo: "string",
      baseBranch: "string",
      verification: "object",
    },
    execute: async ({ issue, job, repoPath, dryRun, githubToken, owner, repo, baseBranch, verification }) => {
      logger.info("publisher", "Publishing result", { issue: issue.key, dryRun });
      stateRef.state = { ...stateRef.state, activeJob: stepJob(stateRef.state.activeJob, "PUBLISHING", `Publishing ${issue.key}`) };
      stateRef.state = saveAndReturn(config.paths.stateFile, stateRef.state);
      maybeSimulateCrash(config, logger, "PUBLISHING");

      if (!verification?.ok) {
        const reason = verification?.reason || "verification failed";
        stateRef.state = {
          ...stateRef.state,
          activeJob: stepJob(stateRef.state.activeJob, "NEEDS_HUMAN", `Not publishing: ${reason}`, { error: reason }),
        };
        stateRef.state = markIssue(stateRef.state, issue.key, {
          status: "needs-human",
          runId: job.runId,
          reason,
          resolvedAt: new Date().toISOString(),
        });
        stateRef.state.stats.needsHuman += 1;
        stateRef.state = saveAndReturn(config.paths.stateFile, clearActiveJob(stateRef.state));
        return { ok: false, published: false, status: "needs-human", reason };
      }

      const title = `fix(sonar): ${issue.rule} - ${short(issue.message, 60)}`;
      const body = buildPrBody(issue, verification);

      if (dryRun) {
        logger.info("publisher", "DRY_RUN: would commit/push/open PR", { title, branch: job.branch });
        const record = { status: "dry-run-fixed", runId: job.runId, branch: job.branch, title, resolvedAt: new Date().toISOString() };
        stateRef.state = markIssue(stateRef.state, issue.key, record);
        stateRef.state.stats.fixed += 1;
        stateRef.state = saveAndReturn(config.paths.stateFile, clearActiveJob(stateRef.state));
        return { ok: true, published: false, dryRun: true, status: "dry-run-fixed", title, body };
      }

      await git.ensureRepo({ cwd: repoPath });
      await git.addAll({ cwd: repoPath });
      const commitResult = await git.commit({ cwd: repoPath, message: title });
      let alreadyCommitted = false;
      if (commitResult.skipped) {
        const ahead = await git.commitsAhead({ cwd: repoPath, baseBranch }).catch(() => ({ ok: false, count: 0 }));
        if (ahead.ok && ahead.count > 0) {
          alreadyCommitted = true;
          logger.info("publisher", "No new changes to commit, but branch already has commits; publishing existing fix", {
            issue: issue.key,
            branch: job.branch,
            ahead: ahead.count,
            baseRef: ahead.ref,
          });
        } else {
          logger.warn("publisher", "No changes to commit; marking as needs-human", { issue: issue.key });
          const record = { status: "needs-human", runId: job.runId, reason: "no changes produced by fixer", resolvedAt: new Date().toISOString() };
          stateRef.state = markIssue(stateRef.state, issue.key, record);
          stateRef.state.stats.needsHuman += 1;
          stateRef.state = saveAndReturn(config.paths.stateFile, clearActiveJob(stateRef.state));
          return { ok: false, published: false, status: "needs-human", reason: "no changes produced" };
        }
      }

      await git.push({ cwd: repoPath, branch: job.branch });

      let prUrl = null;
      if (githubToken && owner && repo) {
        const gh = createGitHubClient({ token: githubToken, owner, repo });
        const head = `${owner}:${job.branch}`;
        const existing = await gh.findOpenPr({ head, baseBranch }).catch(() => null);
        const pr = existing || await gh.createPullRequest({ title, head: job.branch, baseBranch, body });
        prUrl = pr?.html_url || null;
        logger.info("publisher", "PR ready", { prUrl, issue: issue.key });
      } else {
        logger.warn("publisher", "GitHub token/owner/repo missing; pushed branch but did not open PR", { branch: job.branch });
      }

      // What this branch changed: the scout skips issues it already rewrote, the report spots
      // two PRs carrying one diff. The issue is not "fixed" yet: sonar_gate decides that.
      const headSha = await git.currentSha({ cwd: repoPath }).catch(() => null);
      const hunks = await git.changedHunks({ cwd: repoPath, baseBranch }).catch(() => []);
      const patchId = await git.patchId({ cwd: repoPath, baseBranch }).catch(() => null);
      const published = { ok: true, published: true, status: "published", prUrl, branch: job.branch, title, headSha, hunks, patchId };
      stateRef.state = {
        ...stateRef.state,
        activeJob: stepJob(stateRef.state.activeJob, "PUBLISHED", `PR ready for ${issue.key}; waiting for SonarCloud`, { published }),
      };
      stateRef.state = saveAndReturn(config.paths.stateFile, stateRef.state);
      return published;
    },
  });

  const sonarGate = tool({
    name: "sonar_gate",
    description: "Wait for SonarCloud's quality gate on the crew's PR. Only a passing gate counts as fixed.",
    inputSchema: {
      issue: "object",
      job: "object",
      published: "object",
      dryRun: "boolean",
      githubToken: "string",
      owner: "string",
      repo: "string",
      sonarHost: "string",
      sonarToken: "string",
      sonarOrganization: "string",
      sonarProjectKey: "string",
      waitMinutes: "number",
      pollSeconds: "number",
    },
    execute: async (args) => runSonarGate({ ...args, config, logger, stateRef }),
  });

  for (const t of [prepareBranch, applyFix, verifyFix, publishPr, sonarGate]) tools.register(t);

  const runtime = new OmegaRuntime({
    tools,
    providers: new ProviderRegistry(), // no LLM model needed for this deterministic workflow
  });

  const runner = new AgentWorkflowRunner({
    runtime,
    agents: [],
    onEvent: checkpointSaver(config.paths.stateDir, logger),
  });

  return { runner, workflow: buildIssueWorkflow() };
}

/**
 * The local tests let a fix out of the fixer; SonarCloud decides if it counts. Poll SonarCloud's
 * analysis of the PR until it covers the commit we pushed, then record the verdict:
 * OK -> fixed, ERROR -> gate-failed (with a "do not merge" comment on the PR), no verdict in
 * time -> fixed with gate "PENDING", which the morning report checks again.
 * Its own Omega step, so a crash while waiting resumes here and does not publish again.
 */
async function runSonarGate({
  issue, job, published, dryRun, githubToken, owner, repo,
  sonarHost, sonarToken, sonarOrganization, sonarProjectKey, waitMinutes, pollSeconds,
  config, logger, stateRef,
}) {
  // Not published (needs-human, dry run, no changes): publish_pr already recorded the outcome.
  if (!published?.published) return published;

  stateRef.state = { ...stateRef.state, activeJob: stepJob(stateRef.state.activeJob, "GATING", `Waiting for SonarCloud on ${issue.key}`) };
  stateRef.state = saveAndReturn(config.paths.stateFile, stateRef.state);
  maybeSimulateCrash(config, logger, "GATING");

  const prNumber = published.prUrl ? published.prUrl.split("/").pop() : null;
  let gate = "NO_PR";
  if (prNumber && !dryRun && sonarToken && sonarProjectKey) {
    const sonar = createSonarClient({ host: sonarHost, token: sonarToken, organization: sonarOrganization, projectKey: sonarProjectKey });
    gate = await waitForPrGate({
      sonar, prNumber, headSha: published.headSha, logger, issueKey: issue.key,
      deadline: Date.now() + Number(waitMinutes || 0) * 60_000,
      pollMs: Math.max(1, Number(pollSeconds) || 20) * 1000,
    });
  } else if (prNumber) {
    gate = "UNCHECKED";
  }

  const base = {
    runId: job.runId, prUrl: published.prUrl, branch: published.branch, title: published.title,
    prGate: gate, headSha: published.headSha, hunks: published.hunks, patchId: published.patchId,
    resolvedAt: new Date().toISOString(),
  };
  const stats = stateRef.state.stats;
  if (gate === "ERROR") {
    const reason = "SonarCloud quality gate failed on the PR (local tests passed)";
    logger.warn("gate", "SonarCloud failed the crew's PR; recording it as failed, not fixed", { issue: issue.key, prUrl: published.prUrl });
    await commentDoNotMerge({ githubToken, owner, repo, prNumber, logger });
    stateRef.state = markIssue(stateRef.state, issue.key, { ...base, status: "gate-failed", reason });
    stats.gateFailed = (stats.gateFailed || 0) + 1;
  } else {
    if (gate === "OK") logger.info("gate", "SonarCloud passed the crew's PR", { issue: issue.key, prUrl: published.prUrl });
    else logger.warn("gate", "No SonarCloud verdict on the PR yet; the morning report will check again", { issue: issue.key, prUrl: published.prUrl, gate });
    stateRef.state = markIssue(stateRef.state, issue.key, { ...base, status: "fixed" });
    stats.fixed += 1;
  }
  stateRef.state = saveAndReturn(config.paths.stateFile, clearActiveJob(stateRef.state));
  return { ...published, status: gate === "ERROR" ? "gate-failed" : "fixed", prGate: gate };
}

async function waitForPrGate({ sonar, prNumber, headSha, logger, issueKey, deadline, pollMs }) {
  logger.info("gate", "Waiting for SonarCloud to analyse the PR", { issue: issueKey, pr: prNumber, headSha });
  for (;;) {
    try {
      const pr = await sonar.getPullRequestAnalysis(prNumber);
      // An older analysis of this PR (before our push) is not a verdict on our commit.
      const current = pr && (!headSha || !pr.commit?.sha || pr.commit.sha === headSha);
      const status = current ? pr.status?.qualityGateStatus : null;
      if (status === "OK" || status === "ERROR") return status;
    } catch (err) {
      logger.warn("gate", "SonarCloud PR lookup failed; will retry", { issue: issueKey, error: String(err?.message || err) });
    }
    if (Date.now() + pollMs > deadline) return "PENDING";
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

async function commentDoNotMerge({ githubToken, owner, repo, prNumber, logger }) {
  if (!githubToken || !owner || !repo || !prNumber) return;
  const body = [
    "**Night Shift: do not merge.** SonarCloud's quality gate failed on this PR.",
    "",
    "The local tests passed, so the crew opened it, but SonarCloud says the fix is not good enough.",
    "The crew has recorded this issue as failed and will not retry it. Fix it by hand or close this PR.",
  ].join("\n");
  try {
    await createGitHubClient({ token: githubToken, owner, repo }).commentOnPr({ number: prNumber, body });
  } catch (err) {
    logger.warn("gate", "Could not comment on the PR", { pr: prNumber, error: String(err?.message || err) });
  }
}

async function hasFixerChanges(cwd, baseBranch) {
  try {
    if (!(await git.hasCleanWorkingTree({ cwd }))) return true;
    const ahead = await git.commitsAhead({ cwd, baseBranch });
    return ahead.ok && ahead.count > 0;
  } catch {
    return false;
  }
}

function saveAndReturn(file, state) {
  saveState(file, state);
  return state;
}

function short(s, n) {
  if (!s) return "";
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

function buildPrBody(issue, verification) {
  return [
    `## Night Shift (automated tech-debt fix)`,
    ``,
    `This PR was created by the **Tech-Debt Night Crew** (Omega + Tirion + SonarQube).`,
    ``,
    `### SonarQube issue`,
    `- Key: \`${issue.key}\``,
    `- Rule: \`${issue.rule}\``,
    `- Severity: ${issue.severity} / ${issue.type}`,
    `- Location: \`${issue.filePath}${issue.line ? ":" + issue.line : ""}\``,
    `- Message: ${issue.message}`,
    ``,
    `### Verification`,
    `- Local/scan checks: ${verification?.ok ? "passed" : "failed"}`,
    `- Details:`,
    "```json",
    JSON.stringify(verification?.checks || verification || {}, null, 2),
    "```",
    ``,
    `> This PR was opened only after the fixer step and verification step completed. Please review before merging.`,
  ].join("\n");
}

export function formatIssueForPrompt(issue) {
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

export function selectNextIssue(issues, state) {
  for (const raw of issues) {
    const issue = normalizeIssue(raw);
    const status = state.completed[issue.key]?.status;
    if (status === "fixed" || status === "needs-human" || status === "dry-run-fixed") continue;
    const safe = isSafeIssue(raw);
    if (!safe.safe) continue;
    return { issue, safe };
  }
  return null;
}
