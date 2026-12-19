import { runCommand, tail } from "./shell.mjs";

async function git(args, { cwd }) {
  const cmd = `git ${args}`;
  const r = await runCommand(cmd, { cwd, timeoutMs: 120_000 });
  return { ...r, cmd };
}

export async function ensureRepo({ cwd }) {
  const r = await git("rev-parse --is-inside-work-tree", { cwd });
  if (!r.ok) throw new Error(`Target is not a git repo: ${cwd}\n${tail(r.stderr || r.stdout)}`);
}

export async function getCurrentBranch({ cwd }) {
  const r = await git("rev-parse --abbrev-ref HEAD", { cwd });
  if (!r.ok) throw new Error(`git branch failed: ${tail(r.stderr)}`);
  return r.stdout.trim();
}

export async function hasCleanWorkingTree({ cwd }) {
  const r = await git("status --porcelain", { cwd });
  if (!r.ok) throw new Error(`git status failed: ${tail(r.stderr)}`);
  return r.stdout.trim() === "";
}

export async function checkoutBranch({ cwd, branch, create = false, startPoint }) {
  const flag = create ? "-b " : "";
  const base = startPoint ? ` ${startPoint}` : "";
  const r = await git(`checkout ${flag}${branch}${base}`, { cwd });
  if (!r.ok) throw new Error(`git checkout failed: ${tail(r.stderr || r.stdout)}`);
  return r;
}

export async function checkoutExistingOrCreate({ cwd, branch, startPoint }) {
  const existing = await git(`rev-parse --verify ${branch}`, { cwd });
  if (existing.ok) {
    return checkoutBranch({ cwd, branch, create: false });
  }
  return checkoutBranch({ cwd, branch, create: true, startPoint });
}

export async function stashAll({ cwd, message }) {
  const r = await git(`stash push --include-untracked -m "${message}"`, { cwd });
  if (!r.ok) throw new Error(`git stash failed: ${tail(r.stderr || r.stdout)}`);
  return r;
}

export async function addAll({ cwd }) {
  const r = await git("add -A", { cwd });
  if (!r.ok) throw new Error(`git add failed: ${tail(r.stderr)}`);
  return r;
}

export async function commit({ cwd, message }) {
  // avoid committing empty changes
  const clean = await hasCleanWorkingTree({ cwd });
  if (clean) return { ok: true, skipped: true, message: "nothing to commit" };
  const safe = message.replace(/"/g, '\\"');
  const r = await git(`commit -m "${safe}"`, { cwd });
  if (!r.ok) throw new Error(`git commit failed: ${tail(r.stderr || r.stdout)}`);
  return { ...r, skipped: false };
}

export async function push({ cwd, branch }) {
  const r = await git(`push -u origin ${branch}`, { cwd });
  if (!r.ok) throw new Error(`git push failed: ${tail(r.stderr || r.stdout)}`);
  return r;
}

export async function currentSha({ cwd }) {
  const r = await git("rev-parse HEAD", { cwd });
  if (!r.ok) throw new Error(`git rev-parse failed: ${tail(r.stderr)}`);
  return r.stdout.trim();
}

export async function diffStat({ cwd }) {
  const r = await git("diff --stat HEAD~1..HEAD", { cwd });
  return r.ok ? r.stdout.trim() : "";
}

export async function commitsAhead({ cwd, baseBranch }) {
  // Prefer origin/<base> (freshly fetched) but fall back to local base.
  for (const ref of [`origin/${baseBranch}`, baseBranch]) {
    const r = await git(`rev-list --count ${ref}..HEAD`, { cwd });
    if (r.ok) {
      const n = Number(String(r.stdout).trim());
      return { ok: true, ref, count: Number.isFinite(n) ? n : 0 };
    }
  }
  return { ok: false, ref: baseBranch, count: 0 };
}
