import { spawn } from "node:child_process";

// Keep only the tail of a child's output: a stuck, chatty child (a real Tirion run
// spammed stderr for 46 minutes) must not grow the crew's memory for hours.
const MAX_OUTPUT = 1_000_000;
// After the child exits, wait this long for its pipes to close. A grandchild that
// inherited stdout can hold them open forever, which would hang the whole night.
const EXIT_GRACE_MS = 5_000;

export function runCommand(command, { cwd, env, timeoutMs = 10 * 60_000, shell = true } = {}) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const child = spawn(command, {
      cwd,
      env: { ...process.env, ...env },
      shell,
      windowsHide: true,
      // No stdin: a headless child must never sit waiting for input the crew will not send.
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => { stdout = tail(stdout + d.toString(), MAX_OUTPUT); });
    child.stderr.on("data", (d) => { stderr = tail(stderr + d.toString(), MAX_OUTPUT); });

    let killedByTimeout = false;
    let graceTimer = null;
    let settled = false;
    const timer = timeoutMs
      ? setTimeout(() => {
          killedByTimeout = true;
          child.kill("SIGKILL");
        }, timeoutMs)
      : null;

    function finish(result) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(graceTimer);
      child.stdout.destroy();
      child.stderr.destroy();
      resolve({ stdout, stderr, durationMs: Date.now() - startedAt, killedByTimeout, ...result });
    }

    function exited(code, signal) {
      finish({
        ok: code === 0 && !killedByTimeout,
        code,
        signal,
        error: killedByTimeout ? `timeout after ${timeoutMs}ms` : null,
      });
    }

    child.on("error", (err) => finish({ ok: false, code: null, signal: null, error: String(err) }));
    child.on("exit", (code, signal) => { graceTimer = setTimeout(() => exited(code, signal), EXIT_GRACE_MS); });
    child.on("close", exited);
  });
}

export function tail(text, max = 4000) {
  if (!text) return "";
  return text.length > max ? text.slice(-max) : text;
}
