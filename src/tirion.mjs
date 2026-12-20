import fs from "node:fs";
import path from "node:path";
import { runCommand, tail } from "./shell.mjs";

/**
 * Invoke Tirion headlessly to fix a single SonarQube issue.
 *
 * Uses Tirion's headless prompt mode. We write the prompt to a temp file and pass
 * it via `--prompt @file` (supported by Tirion) to avoid shell-quoting issues.
 *
 * TIRION_CMD can override the base command (default: "tirion").
 * Examples:
 *   tirion
 *   tirion --access workspace-write
 */
export async function runTirionFix({ tirionCmd, cwd, issue, dryRun, logger, timeoutMs = 20 * 60_000 }) {
  const prompt = buildPrompt(issue);

  if (dryRun) {
    logger.info("fixer", "DRY_RUN: would invoke Tirion", { tirionCmd, prompt });
    return { ok: true, dryRun: true, prompt, stdout: "", stderr: "", code: 0 };
  }

  const promptDir = path.join(cwd, ".nightshift");
  fs.mkdirSync(promptDir, { recursive: true });
  const promptFile = path.join(promptDir, `prompt-${sanitize(issue.key)}.txt`);
  fs.writeFileSync(promptFile, prompt, "utf8");

  // Prefer --prompt @file form for robust quoting. Allow tirionCmd to be just "tirion" or include flags.
  let base = (tirionCmd || "tirion").trim();
  // Be forgiving if someone set TIRION_CMD="tirion --prompt"
  base = base.replace(/\s+--prompt\s*$/i, "").trim();
  // Anchor regex with ^ and $ to satisfy javascript:S8786 (super-linear backtracking)
  const anchoredBase = base.replace(/^\s*\/\s*([\s\S]*?)\s*\/\s*$/, "^($1)$");
  const cmd = `${anchoredBase} --prompt @${quotePath(promptFile)}`;
  logger.info("fixer", "Invoking Tirion headlessly", { cmd, issue: issue.key, file: issue.filePath, line: issue.line, promptFile });

  const result = await runCommand(cmd, { cwd, timeoutMs });
  try { fs.unlinkSync(promptFile); } catch { /* ignore */ }

  const summary = {
    ok: result.ok,
    code: result.code,
    signal: result.signal,
    durationMs: result.durationMs,
    killedByTimeout: result.killedByTimeout,
    stdoutTail: tail(result.stdout, 2000),
    stderrTail: tail(result.stderr, 2000),
  };

  if (result.ok) {
    logger.info("fixer", "Tirion finished", summary);
  } else {
    logger.error("fixer", "Tirion failed", { ...summary, error: result.error });
  }
  return { ...result, prompt, promptFile, summary };
}

function ruleGuidance(rule) {
  // Learned from a real run: dropping the capture group from /(\d+)min/ does
  // NOT clear javascript:S8786. Sonar wants the regex anchored so the
  // backtracking path is bounded.
  if (rule === "javascript:S8786" || rule === "typescript:S8786") {
    return [
      `Rule-specific guidance:`,
      `- Anchor the regular expression with ^ and $ (for example /^(\\d+)min$/).`,
      `- Do NOT just remove the capturing group; Sonar still reports super-linear backtracking.`,
      `- Keep the captured value so the surrounding code needs no rewrite.`,
    ];
  }
  return [];
}

function buildPrompt(issue) {
  const location = issue.line ? `${issue.filePath}:${issue.line}` : issue.filePath;
  const guidance = ruleGuidance(issue.rule || "");
  return [
    `Fix this SonarQube issue in the repository.`,
    ``,
    `Rule: ${issue.rule || "unknown"}`,
    `Severity: ${issue.severity || "unknown"} (${issue.type || "issue"})`,
    `Location: ${location}`,
    `Message: ${issue.message || ""}`,
    ``,
    `Constraints:`,
    `- Make the smallest safe change that resolves this exact issue.`,
    `- Do not refactor unrelated code.`,
    `- Keep behavior the same except for the fix.`,
    `- If tests or types are affected, update them minimally.`,
    `- After editing, ensure the code compiles/lints if possible.`,
    `- Confirm the fix addresses the reported rule itself, not only that tests pass.`,
    ``,
    ...guidance,
    ...(guidance.length ? [""] : []),
    `Return when the fix is applied.`,
  ].join("\n");
}

function quotePath(p) {
  // Quote path for shell=true on Windows/cmd.
  if (!/[\s"]/g.test(p)) return p;
  return `"${p.replace(/"/g, '\\"')}"`;
}

function sanitize(s) {
  return String(s).replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 60);
}

export function buildPromptPreview(issue) {
  return buildPrompt(issue);
}
