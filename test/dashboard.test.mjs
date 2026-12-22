// The morning dashboard, voice note and chat message, built from real and hostile run files.
// Run: node test/dashboard.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { listShiftIds, loadShift, renderDashboard, writeDashboard, voiceNote } from "../src/dashboard.mjs";
import { chatMessage } from "../src/report.mjs";

// 1. Every real shift in runs/ renders, and the 20 Dec self-fix shift tells the truth about PR #4.
const real = listShiftIds("runs").map((id) => loadShift("runs", id));
assert.ok(real.length >= 7, "every saved shift is on the page");
const html = renderDashboard(real);
assert.ok(!/undefined|NaN/.test(html), "no holes in the page");
const selfFix = real.find((s) => s.runId === "nightshift-20261220T080705Z");
assert.equal(selfFix.summary.thisRun.gateFailed.length, 1, "the PR SonarCloud failed counts as failed");
assert.match(html, /Do not merge <a href="https:\/\/github\.com\/Aditya12D\/tech-debt-night-crew\/pull\/4">PR #4<\/a>/);
const sixHours = real.find((s) => s.runId === "nightshift-20261219T101200Z");
assert.equal(sixHours.summary.shift.durationHours, 6.01);
assert.match(renderDashboard([sixHours]), /quiet for \d+ min: nothing safe left to fix/, "the quiet hours are labelled, not hidden");
const plug = real.find((s) => s.runId === "nightshift-20261219T164448Z");
assert.equal(plug.timeline.restarts.length, 1, "the pull-the-plug gap is on the timeline");
assert.match(renderDashboard([plug]), /plug pulled · restarted \d+ s after the last log line/);

// 2. Voice note: headline first, PRs grouped, signed off.
const voice = voiceNote(selfFix.summary);
assert.match(voice, /^Good morning\./);
assert.match(voice, /Pull requests 1, 2 and 3 passed SonarCloud\. Review and merge them\./);
assert.match(voice, /Do not merge pull request 4\./);
assert.match(voice, /signing off\.$/);

// 3. Chat message: to-do list plus a link to this shift on the dashboard, under Discord's limit.
const chat = chatMessage(selfFix.summary, { dashboardUrl: "https://example.org/ns/" });
assert.match(chat, /⛔ Do not merge PR #4 · SonarCloud failed/);
assert.match(chat, /Full report: https:\/\/example\.org\/ns\/#nightshift-20261220T080705Z/);
assert.ok(chat.length <= 1900);

// 4. Log text is data: a hostile message in the log or summary cannot inject HTML or script.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nightshift-dash-"));
try {
  const runId = "nightshift-hostile";
  const evil = `<img src=x onerror="alert(1)">`;
  fs.writeFileSync(path.join(dir, `${runId}-summary.json`), JSON.stringify({
    runId, generatedAt: "2026-12-22T00:00:00.000Z",
    target: { repo: "o/r", branch: "main", sonarProject: "o_r" },
    thisRun: { fixed: [{ key: "K", status: "fixed", prUrl: "https://github.com/o/r/pull/9", title: evil }], needsHuman: [{ key: "N", reason: evil }] },
    evidence: { log: `runs/${runId}.log` },
  }));
  fs.writeFileSync(path.join(dir, `${runId}.jsonl`), [
    { ts: "2026-12-22T00:00:00.000Z", level: "INFO", agent: "system", msg: "Night Shift starting", data: {} },
    { ts: "2026-12-22T00:05:00.000Z", level: "WARN", agent: "fixer", msg: evil, data: {} },
  ].map((e) => JSON.stringify(e)).join("\n"));
  const out = path.join(dir, "site", "index.html");
  assert.equal(writeDashboard({ runsDir: dir, outFile: out }).shifts, 1);
  const page = fs.readFileSync(out, "utf8");
  assert.ok(!page.includes(evil), "hostile text is escaped");
  assert.match(page, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log("dashboard test passed");
