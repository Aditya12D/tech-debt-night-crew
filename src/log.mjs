import fs from "node:fs";
import path from "node:path";

function ts() {
  return new Date().toISOString();
}

function fmtLine(level, agent, msg, data) {
  const base = { ts: ts(), level, agent, msg };
  const payload = data === undefined ? base : { ...base, data };
  return JSON.stringify(payload);
}

export function createLogger({ runId, runsDir, alsoConsole = true }) {
  fs.mkdirSync(runsDir, { recursive: true });
  const file = path.join(runsDir, `${runId}.jsonl`);
  const humanFile = path.join(runsDir, `${runId}.log`);

  function write(level, agent, msg, data) {
    const line = fmtLine(level, agent, msg, data);
    const human = `[${ts()}] [${level}] [${agent}] ${msg}${data !== undefined ? " " + safeInline(data) : ""}`;
    fs.appendFileSync(file, line + "\n", "utf8");
    fs.appendFileSync(humanFile, human + "\n", "utf8");
    if (alsoConsole) {
      const out = level === "ERROR" ? console.error : console.log;
      out(human);
    }
  }

  return {
    file,
    humanFile,
    info: (agent, msg, data) => write("INFO", agent, msg, data),
    warn: (agent, msg, data) => write("WARN", agent, msg, data),
    error: (agent, msg, data) => write("ERROR", agent, msg, data),
    event: (agent, msg, data) => write("EVENT", agent, msg, data),
  };
}

function safeInline(data) {
  try {
    const s = JSON.stringify(data);
    return s.length > 500 ? s.slice(0, 500) + "..." : s;
  } catch {
    return String(data);
  }
}

export function makeRunId() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const stamp = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
  return `nightshift-${stamp}`;
}
