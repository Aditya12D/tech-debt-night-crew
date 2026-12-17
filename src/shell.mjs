import { spawn } from "node:child_process";

export function runCommand(command, { cwd, env, timeoutMs = 10 * 60_000, shell = true } = {}) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const child = spawn(command, {
      cwd,
      env: { ...process.env, ...env },
      shell,
      windowsHide: true,
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => { stdout += d.toString(); });
    child.stderr.on("data", (d) => { stderr += d.toString(); });

    let killedByTimeout = false;
    const timer = timeoutMs
      ? setTimeout(() => {
          killedByTimeout = true;
          child.kill("SIGKILL");
        }, timeoutMs)
      : null;

    child.on("error", (err) => {
      if (timer) clearTimeout(timer);
      resolve({ ok: false, code: null, signal: null, stdout, stderr, error: String(err), durationMs: Date.now() - startedAt, killedByTimeout });
    });

    child.on("close", (code, signal) => {
      if (timer) clearTimeout(timer);
      resolve({
        ok: code === 0 && !killedByTimeout,
        code,
        signal,
        stdout,
        stderr,
        error: killedByTimeout ? `timeout after ${timeoutMs}ms` : null,
        durationMs: Date.now() - startedAt,
        killedByTimeout,
      });
    });
  });
}

export function tail(text, max = 4000) {
  if (!text) return "";
  return text.length > max ? text.slice(-max) : text;
}
