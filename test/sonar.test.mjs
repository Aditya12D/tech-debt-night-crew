// Checks the 30-minute effort cap reads every part of a Sonar effort. Run: node test/sonar.test.mjs
import assert from "node:assert/strict";
import { isSafeIssue } from "../src/sonar.mjs";

const safe = (effort) => isSafeIssue({ rule: "javascript:S8786", type: "CODE_SMELL", severity: "MAJOR", component: "p:src/a.js", line: 1, effort }).safe;

assert.equal(safe("20min"), true);
assert.equal(safe("30min"), true);
assert.equal(safe(undefined), true, "no effort recorded: other gates still apply");
assert.equal(safe("31min"), false);
assert.equal(safe("1h"), false);
assert.equal(safe("1h30min"), false, "90 minutes: the old parser read 30, the anchored one read unknown");
assert.equal(safe("1d2h"), false, "Tirion's anchored version read this as unknown, so it passed the cap");
assert.equal(safe("1h 30min"), false);

console.log("sonar test passed");
