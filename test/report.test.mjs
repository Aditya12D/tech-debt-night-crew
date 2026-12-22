// Checks the morning report says what happened, owns up to warnings, and links only real files.
// Run: node test/report.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { summarizeRun, renderMorningReport, writeMorningReport } from "../src/report.mjs";

const runId = "nightshift-test";
const config = { targetRepoOwner: "o", targetRepoName: "r", targetDefaultBranch: "main", sonar: { projectKey: "o_r" } };
const ev = (ts, level, agent, msg, data) => ({ ts, level, agent, msg, data });

// A shift with one real kill: two starts, one warning, one fix with a PR.
const state = {
  completed: {
    A: { status: "fixed", runId, prUrl: "https://github.com/o/r/pull/1", title: "fix A" },
    B: { status: "fixed", runId: "older-run", prUrl: "https://github.com/o/r/pull/0" },
  },
};
const events = [
  ev("2026-12-19T00:00:00.000Z", "INFO", "system", "Night Shift starting"),
  ev("2026-12-19T00:00:10.000Z", "INFO", "system", "Night Shift starting"),
  ev("2026-12-19T00:00:11.000Z", "WARN", "system", "Found interrupted active job; resuming"),
  ev("2026-12-19T00:01:00.000Z", "INFO", "verifier", "Quality gate status", { status: "OK" }),
];
const summary = summarizeRun({ state, runId, config, events, prGates: { "https://github.com/o/r/pull/1": "OK" } });
const md = renderMorningReport(summary);

assert.match(md, /fixed 1 issue and left 1 PR for your review\. Nothing broke\. Someone pulled the plug 1 time/);
assert.match(md, /This shift: \*\*1 fixed\*\*, \*\*0 need you\*\*, \*\*0 failed\*\*, \*\*0 skipped as already covered\*\*/);
assert.match(md, /All shifts so far: 2 fixed/);
assert.match(md, /1x WARN \[system\] Found interrupted active job; resuming/);
assert.match(md, /Review and merge https:\/\/github\.com\/o\/r\/pull\/1 \(SonarCloud check passed/);
assert.ok(!md.includes("pull/0"), "only this run's PRs are in the to-do list");
assert.match(md, /Pull-the-plug proof: `runs\/nightshift-test\.log`/);
assert.ok(!md.includes(".mp4"), "the video is not in the repo, so the report must not link it");

// A quiet shift with an error must not claim nothing broke.
const quiet = renderMorningReport(summarizeRun({
  state: { completed: {} }, runId, config,
  events: [ev("2026-12-19T00:00:00.000Z", "ERROR", "scout", "SonarQube request failed")],
}));
assert.match(quiet, /the crew fixed 0 issues\.(?! Nothing broke)/);
assert.match(quiet, /Nothing to do\. Go get breakfast\./);
assert.match(quiet, /CRASH-RESUME-PROOF\.md/);

// Local tests passed but SonarCloud failed the PR: the report must say so and must not say "merge".
const gateFail = renderMorningReport(summarizeRun({ state, runId, config, events, prGates: { "https://github.com/o/r/pull/1": "ERROR" } }));
assert.match(gateFail, /But 1 PR failed SonarCloud's check, so don't merge it as is\./);
assert.ok(!gateFail.includes("Nothing broke"));
assert.match(gateFail, /Do not merge https:\/\/github\.com\/o\/r\/pull\/1/);
assert.match(gateFail, /SonarCloud's quality gate failed on https:\/\/github\.com\/o\/r\/pull\/1/);

// No gate result yet: no merge advice either way.
const pending = renderMorningReport(summarizeRun({ state, runId, config, events }));
assert.match(pending, /Review https:\/\/github\.com\/o\/r\/pull\/1 \(SonarCloud check not reported yet/);

// Additional tests for gate-failed status, duplicates, and covered records
const advancedState = {
  completed: {
    // gate-failed record
    GF: { status: "gate-failed", runId, prUrl: "https://github.com/o/r/pull/99", reason: "sonar failed" },
    // two fixed records with the same patchId
    F1: { status: "fixed", runId, prUrl: "https://github.com/o/r/pull/10", patchId: "patch-123" },
    F2: { status: "fixed", runId, prUrl: "https://github.com/o/r/pull/11", patchId: "patch-123" },
    // covered record
    CV: { status: "covered", runId, coveredBy: "https://github.com/o/r/pull/5" },
  },
};
const advancedSummary = summarizeRun({ state: advancedState, runId, config, events, prGates: {} });
const advancedMd = renderMorningReport(advancedSummary);

// A gate-failed record counts as failed not fixed
assert.match(advancedMd, /This shift: \*\*2 fixed\*\*, \*\*0 need you\*\*, \*\*1 failed\*\*, \*\*1 skipped as already covered\*\*/);
assert.match(advancedMd, /SonarCloud's quality gate failed on https:\/\/github\.com\/o\/r\/pull\/99/);
assert.match(advancedMd, /- Do not merge https:\/\/github\.com\/o\/r\/pull\/99: its SonarCloud check failed/);

// Two fixed records with the same patchId produce duplicateOf message and Close second PR
assert.match(advancedMd, /- \`F2\` - PR: https:\/\/github\.com\/o\/r\/pull\/11 \(duplicate of https:\/\/github\.com\/o\/r\/pull\/10\)/);
assert.match(advancedMd, /- Close https:\/\/github\.com\/o\/r\/pull\/11: it is the same change as https:\/\/github\.com\/o\/r\/pull\/10\./);
assert.ok(!advancedMd.includes("Review and merge https://github.com/o/r/pull/11"), "duplicate PR is not reviewed/merged");

// Covered record produces Nothing to do for line and skipped count
assert.match(advancedMd, /- Nothing to do for \`CV\`: https:\/\/github\.com\/o\/r\/pull\/5 already changed that line\./);

// The headline counts the gate-failed PR among the PRs it left, then says not to merge it.
assert.match(advancedMd, /fixed 2 issues and left 3 PRs for your review\. But 1 PR failed SonarCloud's check/);
assert.match(advancedMd, /All shifts so far: 2 fixed, 0 need you, 1 failed, 1 skipped as already covered/);

// A PR stored as fixed that SonarCloud later failed is reported as failed, not fixed.
const lateFail = summarizeRun({ state, runId, config, events, prGates: { "https://github.com/o/r/pull/1": "ERROR" } });
assert.equal(lateFail.thisRun.fixed.length, 0);
assert.equal(lateFail.thisRun.gateFailed.length, 1);

console.log("report test passed");

// Webhook test: when REPORT_WEBHOOK_URL is set (and not dry-run), writeMorningReport POSTs to the webhook.
async function testWebhook() {
  let posted = null;
  const originalFetch = global.fetch;
  global.fetch = async (url, options) => {
    posted = { url, options };
    return { ok: true, text: async () => "ok" };
  };
  try {
    const webhookConfig = {
      ...config,
      reportWebhookUrl: "https://example.com/webhook",
      run: { dryRun: false },
    };
    await writeMorningReport({
      runsDir: fs.mkdtempSync(path.join(os.tmpdir(), "nightshift-webhook-")), // never write into the evidence folder
      runId: "webhook-test-run",
      config: webhookConfig,
      stateFile: "nonexistent.json",
    });
    assert.equal(posted.url, "https://example.com/webhook");
    const body = JSON.parse(posted.options.body);
    assert.match(body.text, /Good morning/);
    assert.match(body.content, /webhook-test-run-morning-report\.md/);
    assert.match(body.text, /Your move:/, "the chat message carries the to-do list, not just the headline");
    console.log("webhook test passed");
  } finally {
    global.fetch = originalFetch;
  }
}
await testWebhook();
