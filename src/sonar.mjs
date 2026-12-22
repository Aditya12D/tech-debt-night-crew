/**
 * SonarQube Cloud API client (read-only + status checks).
 * Docs: https://sonarcloud.io/web_api
 */

function authHeader(token) {
  // SonarQube uses token as basic auth username with empty password.
  const b64 = Buffer.from(`${token}:`).toString("base64");
  return { Authorization: `Basic ${b64}` };
}

async function getJson(url, token) {
  const res = await fetch(url, {
    headers: { ...authHeader(token), Accept: "application/json" },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`SonarQube API ${res.status} ${res.statusText} for ${url}: ${text.slice(0, 500)}`);
  }
  return res.json();
}

export function createSonarClient({ host, token, organization, projectKey }) {
  const base = host.replace(/\/$/, "");

  return {
    host,
    projectKey,

    // Pass pullRequest to read the gate SonarCloud computed for that PR instead of main.
    async getQualityGate({ pullRequest } = {}) {
      const params = new URLSearchParams({ projectKey });
      if (pullRequest) params.set("pullRequest", String(pullRequest));
      return getJson(`${base}/api/qualitygates/project_status?${params.toString()}`, token);
    },

    // SonarCloud's latest analysis of one PR: { status: { qualityGateStatus }, commit: { sha } },
    // or null if it has not analysed that PR yet.
    async getPullRequestAnalysis(number) {
      const params = new URLSearchParams({ project: projectKey });
      const data = await getJson(`${base}/api/project_pull_requests/list?${params.toString()}`, token);
      return (data.pullRequests || []).find((pr) => String(pr.key) === String(number)) || null;
    },

    async getOpenIssues({ page = 1, pageSize = 100 } = {}) {
      // Fetch open, unresolved issues. We keep the query narrow & safe.
      const params = new URLSearchParams({
        organization,
        componentKeys: projectKey,
        issueStatuses: "OPEN,CONFIRMED",
        p: String(page),
        ps: String(pageSize),
        s: "SEVERITY",
        additionalFields: "_all",
      });
      const url = `${base}/api/issues/search?${params.toString()}`;
      return getJson(url, token);
    },

    async getIssue(issueKey) {
      const params = new URLSearchParams({ issues: issueKey, additionalFields: "_all" });
      const url = `${base}/api/issues/search?${params.toString()}`;
      const data = await getJson(url, token);
      return (data.issues || [])[0] || null;
    },

    async getMeasures() {
      const params = new URLSearchParams({
        component: projectKey,
        metricKeys: "bugs,vulnerabilities,code_smells,security_hotspots,duplicated_lines_density,coverage,ncloc",
      });
      const url = `${base}/api/measures/component?${params.toString()}`;
      return getJson(url, token);
    },

    projectUrl() {
      return `${base}/project/overview?id=${encodeURIComponent(projectKey)}`;
    },

    issueUrl(issueKey) {
      return `${base}/project/issues?open=${encodeURIComponent(issueKey)}&id=${encodeURIComponent(projectKey)}`;
    },
  };
}

/**
 * Filter to "safe" issues the crew can attempt automatically.
 * Conservative by default: small code smells / obvious bugs, with a file location.
 */
const SAFE_RULE_PREFIXES = [
  "javascript:S1481", // unused local variable
  "javascript:S1854", // useless assignment
  "typescript:S1481",
  "typescript:S1854",
  "python:S1481",
  "python:S1854",
  "java:S1481",
  "java:S1854",
  "java:S1068",  // unused private field
  "java:S1144",  // unused private method
  "githubactions:S7637", // pin GitHub Actions to full commit SHA (small, deterministic)
  "common-",
];

const RISKY_TYPES = new Set(["SECURITY_HOTSPOT", "VULNERABILITY"]);

export function isSafeIssue(issue) {
  if (!issue) return { safe: false, reason: "missing issue" };
  if (RISKY_TYPES.has(issue.type) && issue.severity === "BLOCKER") {
    return { safe: false, reason: "high-risk security issue" };
  }
  // Require a concrete file location so Tirion has something to edit.
  const comp = issue.component || "";
  if (!comp.includes(":")) return { safe: false, reason: "no file component" };
  if (!issue.line && !(issue.textRange && issue.textRange.startLine)) {
    // Allow file-level issues only if they look like simple cleanup rules.
  }
  const rule = issue.rule || "";
  const isSimple = SAFE_RULE_PREFIXES.some((p) => rule.startsWith(p)) ||
    ["CODE_SMELL"].includes(issue.type);
  if (!isSimple) return { safe: false, reason: `rule not in safe list (${rule})` };
  // Avoid huge effort items.
  const effort = parseEffortMinutes(issue.effort || issue.debt);
  if (effort !== null && effort > 30) return { safe: false, reason: `too large (${issue.effort || issue.debt})` };
  return { safe: true, reason: "safe" };
}

// Sonar efforts look like "20min", "1h30min" or "1d2h" (a day is 8 h). One anchored pattern reads every
// part, so a compound effort cannot slip past the 30-minute cap as "unknown", and it cannot backtrack (S8786).
function parseEffortMinutes(effort) {
  if (!effort || typeof effort !== "string") return null;
  const m = effort.replaceAll(" ", "").match(/^(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)min)?$/);
  if (!m || !(m[1] || m[2] || m[3])) return null;
  return Number(m[1] || 0) * 8 * 60 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
}

export function normalizeIssue(issue) {
  const component = issue.component || "";
  // Sonar component is usually "projectKey:path/to/file"
  const filePath = component.includes(":") ? component.split(":").slice(1).join(":") : component;
  return {
    key: issue.key,
    rule: issue.rule,
    severity: issue.severity,
    type: issue.type,
    message: issue.message,
    component,
    filePath,
    line: issue.line || issue.textRange?.startLine || null,
    endLine: issue.textRange?.endLine || null,
    effort: issue.effort || issue.debt || null,
    status: issue.status,
    url: null,
  };
}
