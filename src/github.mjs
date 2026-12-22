/**
 * Minimal GitHub REST helper for opening pull requests.
 * Uses GITHUB_TOKEN (repo scope) if provided.
 */
export function createGitHubClient({ token, owner, repo }) {
  const base = "https://api.github.com";

  async function request(method, path, body) {
    if (!token) throw new Error("Missing GITHUB_TOKEN (needed to open PRs)");
    if (!owner || !repo) throw new Error("Missing TARGET_REPO_OWNER / TARGET_REPO_NAME (needed to open PRs)");
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json;
    try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
    if (!res.ok) {
      const msg = json?.message || text;
      throw new Error(`GitHub API ${res.status} ${res.statusText}: ${msg}`);
    }
    return json;
  }

  return {
    async findOpenPr({ head, baseBranch }) {
      // head must be "owner:branch"
      const q = new URLSearchParams({ state: "open", head, base: baseBranch });
      const prs = await request("GET", `/repos/${owner}/${repo}/pulls?${q.toString()}`);
      return Array.isArray(prs) && prs.length > 0 ? prs[0] : null;
    },

    async createPullRequest({ title, head, baseBranch, body }) {
      return request("POST", `/repos/${owner}/${repo}/pulls`, {
        title,
        head,
        base: baseBranch,
        body,
      });
    },

    async commentOnPr({ number, body }) {
      return request("POST", `/repos/${owner}/${repo}/issues/${number}/comments`, { body });
    },
  };
}
