// Offline smoke test of the real (non-dry) fix path: branch -> Tirion -> npm test -> commit/push.
// A fake Tirion stands in for the real one and a local bare repo stands in for GitHub, so this
// needs no tokens or network. Run: npm run test:smoke
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createCrew } from "../src/crew.mjs";
import { createLogger } from "../src/log.mjs";
import { newJob } from "../src/state.mjs";

const root = path.resolve(`.state/smoke-${process.pid}`);
const remote = path.join(root, "remote.git");
const repo = path.join(root, "repo");
fs.mkdirSync(root, { recursive: true });

// Ignore the user's git config (signing, hooks) so commits are deterministic.
Object.assign(process.env, {
  GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "smoke", GIT_AUTHOR_EMAIL: "smoke@example.invalid",
  GIT_COMMITTER_NAME: "smoke", GIT_COMMITTER_EMAIL: "smoke@example.invalid",
});
const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();

execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
execFileSync("git", ["clone", "-q", remote, repo]);
fs.writeFileSync(path.join(repo, "package.json"), JSON.stringify({ name: "t", scripts: { test: "node check.js" } }));
fs.writeFileSync(path.join(repo, "a.js"), "module.exports = 2;\n");
fs.writeFileSync(path.join(repo, "check.js"), "if (require('./a.js') !== 2) process.exit(1);\n");
git("checkout", "-q", "-b", "main");
git("add", "-A");
git("commit", "-q", "-m", "init");
git("push", "-q", "-u", "origin", "main");

// FAKE_MODE picks the behaviour: fix | commit-hang | fail | break
const fake = path.join(root, "fake-tirion.mjs");
fs.writeFileSync(fake, `
import fs from "node:fs"; import { execSync } from "node:child_process";
const mode = process.env.FAKE_MODE;
if (mode === "fail") { console.error("rate limited"); process.exit(1); }
if (mode === "break") { fs.writeFileSync("a.js", "module.exports = 3;\\n"); process.exit(0); }
fs.writeFileSync("fixed-" + Date.now() + ".txt", "fixed\\n");
if (mode === "commit-hang") {
  execSync("git add -A && git commit -q -m fix");
  console.log("I have successfully resolved the SonarQube issue");
  setInterval(() => process.stderr.write("release "), 50);
}
`);

const config = {
  targetRepoPath: repo, targetRepoOwner: "", targetRepoName: "", targetDefaultBranch: "main",
  sonar: { host: "https://sonarcloud.io", token: "", organization: "", projectKey: "" },
  github: { token: "" },
  tirion: { cmd: `"${process.execPath}" "${fake}"`, timeoutMinutes: 0.05 },
  run: { hours: 1, maxIssuesPerRun: 9, maxAttemptsPerIssue: 1, pollIntervalSeconds: 1, dryRun: false, simulateCrashAt: "" },
  paths: { runsDir: root, stateDir: root, stateFile: path.join(root, "state.json") },
};
const logger = createLogger({ runId: "smoke", runsDir: root, alsoConsole: false });
const stateRef = { state: { completed: {}, stats: { fixed: 0, needsHuman: 0 }, activeJob: null } };

async function fixIssue(key, mode) {
  process.env.FAKE_MODE = mode;
  const issue = { key, rule: "javascript:S1481", severity: "MINOR", type: "CODE_SMELL", filePath: "a.js", line: 1, message: "m" };
  stateRef.state.activeJob = newJob({ runId: "smoke", issue });
  const { runner, workflow } = createCrew({ config, logger, stateRef });
  await runner.run(workflow, { input: { runId: "smoke", issue, job: stateRef.state.activeJob, config } });
  return stateRef.state.completed[key];
}
const remoteHasBranch = (key) => git("ls-remote", "--heads", "origin", `nightshift/fix-${key}`) !== "";

try {
  assert.equal((await fixIssue("K1", "fix")).status, "fixed");
  assert.ok(remoteHasBranch("K1"), "clean fix is pushed");

  const t0 = Date.now();
  assert.equal((await fixIssue("K2", "commit-hang")).status, "fixed", "fix committed before a timeout is still published");
  assert.ok(remoteHasBranch("K2"));
  assert.ok(Date.now() - t0 < 30_000, "a hung Tirion is cut off by the timeout");

  const k3 = await fixIssue("K3", "fail");
  assert.equal(k3.status, "needs-human");
  assert.match(k3.reason, /Fixer did not produce a fix/);
  assert.ok(!remoteHasBranch("K3"), "nothing is published when Tirion fails");

  assert.equal((await fixIssue("K4", "break")).status, "needs-human", "failing tests block publishing");
  assert.equal((await fixIssue("K5", "fix")).status, "fixed");
  const changed = git("diff", "--name-only", "origin/main", "origin/nightshift/fix-K5");
  assert.ok(!changed.split("\n").includes("a.js"), "K4's broken edit must not leak into K5's PR");
  assert.match(git("stash", "list"), /leftovers before nightshift\/fix-K5/, "leftovers are stashed, not deleted");

  // sonar_gate: SonarCloud fails the PR. A stale OK for an older commit must not count, and
  // the issue is recorded as gate-failed (not fixed) with a "do not merge" comment on the PR.
  const calls = [];
  let sonarPolls = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    calls.push(`${opts.method || "GET"} ${u}`);
    const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    if (u.includes("/api/project_pull_requests/list")) {
      sonarPolls += 1;
      return json({ pullRequests: [sonarPolls === 1
        ? { key: "77", status: { qualityGateStatus: "OK" }, commit: { sha: "an-older-commit" } }
        : { key: "77", status: { qualityGateStatus: "ERROR" } }] });
    }
    if (u.includes("/pulls?")) return json([]);
    if (u.endsWith("/pulls")) return json({ html_url: "https://github.com/o/r/pull/77" });
    if (u.endsWith("/issues/77/comments")) return json({ id: 1 });
    throw new Error(`unexpected fetch ${u}`);
  };
  Object.assign(config, { targetRepoOwner: "o", targetRepoName: "r" });
  config.github.token = "fake";
  config.sonar = { host: "https://sonarcloud.io", token: "fake", organization: "o", projectKey: "o_r" };
  config.run.prGateWaitMinutes = 1;
  config.run.prGatePollSeconds = 1;
  try {
    const k6 = await fixIssue("K6", "fix");
    assert.equal(k6.status, "gate-failed", "a PR SonarCloud fails is not counted as fixed");
    assert.equal(k6.prGate, "ERROR");
    assert.equal(sonarPolls, 2, "the stale OK for an older commit was ignored");
    assert.ok(calls.some((c) => c.startsWith("POST") && c.endsWith("/issues/77/comments")), "the PR gets a do-not-merge comment");
    assert.ok(Array.isArray(k6.hunks) && k6.hunks.length === 0, "an added file changes no base lines");
    assert.ok(k6.patchId, "the diff's patch id is recorded for duplicate detection");
    assert.equal(stateRef.state.activeJob, null);
  } finally {
    globalThis.fetch = realFetch;
  }

  console.log("real-path smoke test passed");
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
