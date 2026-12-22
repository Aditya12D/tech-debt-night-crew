// Unit checks for the duplicate guard: diff hunks and the scout's "already covered" test.
// Run: node test/crew.test.mjs
import assert from "node:assert/strict";
import { parseHunks } from "../src/git.mjs";
import { findCoveringFix, isDone } from "../src/state.mjs";

const diff = [
  "diff --git a/src/sonar.mjs b/src/sonar.mjs",
  "--- a/src/sonar.mjs",
  "+++ b/src/sonar.mjs",
  "@@ -173,3 +173,3 @@ function parseEffortMinutes(effort) {",
  "@@ -190 +190 @@ export function normalizeIssue(issue) {",
  "@@ -200,0 +201,2 @@",
  "diff --git a/new.js b/new.js",
  "--- /dev/null",
  "+++ b/new.js",
  "@@ -0,0 +1,4 @@",
].join("\n");
assert.deepEqual(parseHunks(diff), [
  { file: "src/sonar.mjs", start: 173, end: 175 },
  { file: "src/sonar.mjs", start: 190, end: 190 },
  { file: "src/sonar.mjs", start: 200, end: 200 },
]);

// The self-fix shift's case: one PR rewrote all three regexes on lines 173-175.
const state = {
  completed: {
    A: { status: "fixed", prUrl: "https://github.com/o/r/pull/1", hunks: [{ file: "src/sonar.mjs", start: 173, end: 175 }] },
    B: { status: "needs-human", hunks: [{ file: "src/x.js", start: 1, end: 99 }] },
  },
};
assert.deepEqual(findCoveringFix(state, { filePath: "src/sonar.mjs", line: 174 }), { key: "A", prUrl: "https://github.com/o/r/pull/1" });
assert.equal(findCoveringFix(state, { filePath: "src/sonar.mjs", line: 176 }), null);
assert.equal(findCoveringFix(state, { filePath: "src/x.js", line: 5 }), null, "an unpublished attempt covers nothing");
assert.equal(findCoveringFix(state, { filePath: "src/sonar.mjs", line: null }), null);

// Neither a gate failure nor a covered issue is retried.
assert.ok(isDone({ completed: { K: { status: "gate-failed" } } }, "K"));
assert.ok(isDone({ completed: { K: { status: "covered" } } }, "K"));

console.log("crew test passed");
