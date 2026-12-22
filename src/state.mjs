import fs from "node:fs";
import path from "node:path";

const EMPTY = () => ({
  version: 1,
  repo: null,
  lastRunId: null,
  activeJob: null, // { runId, issueKey, status, step, branch, attempts, startedAt, updatedAt, history: [], error? }
  completed: {},   // issueKey -> { status, prUrl, resolvedAt, runId, summary }
  stats: { runs: 0, fixed: 0, failed: 0, skipped: 0, needsHuman: 0, gateFailed: 0, covered: 0 },
});

export function loadState(file) {
  try {
    const raw = fs.readFileSync(file, "utf8");
    const data = JSON.parse(raw);
    return { ...EMPTY(), ...data };
  } catch (err) {
    if (err && err.code === "ENOENT") return EMPTY();
    throw err;
  }
}

export function saveState(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
  fs.renameSync(tmp, file);
}

export function withActiveJob(state, job) {
  return { ...state, activeJob: job, lastRunId: job?.runId ?? state.lastRunId };
}

export function clearActiveJob(state) {
  return { ...state, activeJob: null };
}

export function markIssue(state, issueKey, record) {
  return {
    ...state,
    completed: { ...state.completed, [issueKey]: record },
  };
}

export function isDone(state, issueKey, { dryRun = false } = {}) {
  const r = state.completed[issueKey];
  // A dry run changed nothing in the real repo, so it must not hide the issue from a real run.
  if (r?.status === "dry-run-fixed") return dryRun;
  return !!r && ["fixed", "needs-human", "skipped", "gate-failed", "covered"].includes(r.status);
}

export function newJob({ runId, issue }) {
  const now = new Date().toISOString();
  return {
    runId,
    issueKey: issue.key,
    issue,
    status: "QUEUED",
    step: "QUEUED",
    branch: `nightshift/fix-${sanitize(issue.key)}`,
    attempts: 0,
    prUrl: null,
    startedAt: now,
    updatedAt: now,
    error: null,
    history: [{ ts: now, step: "QUEUED", msg: "Job created" }],
  };
}

export function stepJob(job, step, msg, extra = {}) {
  const now = new Date().toISOString();
  return {
    ...job,
    ...extra,
    step,
    status: step,
    updatedAt: now,
    history: [...(job.history || []), { ts: now, step, msg, ...(extra.error ? { error: String(extra.error) } : {}) }],
  };
}

export function failJob(job, error, step = "FAILED") {
  return stepJob(job, step, "Job failed", { error: String(error?.stack || error) });
}

function sanitize(s) {
  return String(s).replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 60);
}

// The crew PR (fixed or gate-failed, from any shift) whose diff touched this issue's line, if any.
export function findCoveringFix(state, issue) {
  if (!issue?.filePath || !issue.line) return null;
  for (const [key, r] of Object.entries(state.completed || {})) {
    if (!["fixed", "gate-failed"].includes(r.status) || !Array.isArray(r.hunks)) continue;
    const hit = r.hunks.some((h) => h.file === issue.filePath && issue.line >= h.start && issue.line <= h.end);
    if (hit) return { key, prUrl: r.prUrl || null };
  }
  return null;
}
