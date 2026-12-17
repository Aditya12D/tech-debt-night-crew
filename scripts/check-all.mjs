import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const roots = ["src", "scripts"];
let failed = 0;

for (const root of roots) {
  const dir = path.resolve(root);
  if (!fs.existsSync(dir)) continue;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".mjs")) continue;
    const file = path.join(dir, entry.name);
    const result = spawnSync(process.execPath, ["--check", file], { stdio: "inherit" });
    if (result.status !== 0) failed += 1;
  }
}

if (failed > 0) {
  console.error(`${failed} file(s) failed syntax check`);
  process.exit(1);
}

console.log("All JavaScript files passed syntax check");
