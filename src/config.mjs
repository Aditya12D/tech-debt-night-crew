import "dotenv/config";
import path from "node:path";

function env(name, fallback = undefined) {
  const v = process.env[name];
  if (v === undefined || v === "") return fallback;
  return v;
}

function required(name) {
  const v = env(name);
  if (!v) throw new Error(`Missing required env var: ${name} (see .env.example)`);
  return v;
}

function bool(name, fallback = false) {
  const v = env(name);
  if (v === undefined) return fallback;
  return ["1", "true", "yes", "on"].includes(String(v).toLowerCase());
}

function num(name, fallback) {
  const v = env(name);
  if (v === undefined) return fallback;
  const n = Number(v);
  if (Number.isNaN(n)) throw new Error(`Env var ${name} must be a number`);
  return n;
}

export function loadConfig({ dryRunOverride } = {}) {
  const dryRun = dryRunOverride ?? bool("DRY_RUN", false);
  const sonarHost = env("SONAR_HOST_URL", "https://sonarcloud.io").replace(/\/$/, "");
  const targetRepoPath = path.resolve(env("TARGET_REPO_PATH", process.cwd()));

  return {
    targetRepoPath,
    targetRepoOwner: env("TARGET_REPO_OWNER", ""),
    targetRepoName: env("TARGET_REPO_NAME", ""),
    targetDefaultBranch: env("TARGET_DEFAULT_BRANCH", "main"),

    sonar: {
      host: sonarHost,
      token: env("SONAR_TOKEN", ""),
      organization: requiredIf(!dryRun, "SONAR_ORGANIZATION"),
      projectKey: requiredIf(!dryRun, "SONAR_PROJECT_KEY"),
    },

    github: {
      token: env("GITHUB_TOKEN", ""),
    },

    reportWebhookUrl: env("REPORT_WEBHOOK_URL", ""),
    // Public URL of the morning dashboard (GitHub Pages); the chat message links each shift there.
    reportDashboardUrl: env("REPORT_DASHBOARD_URL", ""),

    tirion: {
      // Base Tirion command. The runner appends: --prompt @<tempfile>
      // Example: "tirion" or "tirion --access workspace-write"
      cmd: env("TIRION_CMD", "tirion"),
      // A clean fix took ~80s in real runs; this only bounds a Tirion that never exits.
      timeoutMinutes: num("TIRION_TIMEOUT_MINUTES", 20),
    },

    run: {
      hours: num("RUN_HOURS", 6),
      maxIssuesPerRun: num("MAX_ISSUES_PER_RUN", 20),
      maxAttemptsPerIssue: num("MAX_ATTEMPTS_PER_ISSUE", 2),
      pollIntervalSeconds: num("POLL_INTERVAL_SECONDS", 60),
      // How long sonar_gate waits for SonarCloud to analyse a crew PR before leaving it "pending".
      prGateWaitMinutes: num("SONAR_PR_GATE_WAIT_MINUTES", 10),
      prGatePollSeconds: num("SONAR_PR_GATE_POLL_SECONDS", 20),
      dryRun,
      simulateCrashAt: env("SIMULATE_CRASH_AT", ""), // e.g. BRANCHED|PATCHING|VERIFYING|PUBLISHING|GATING (demo pull-the-plug)
    },

    paths: {
      runsDir: path.resolve("runs"),
      stateDir: path.resolve(".state"),
      stateFile: path.resolve(".state/state.json"),
      eventsFile: path.resolve(".state/events.jsonl"),
    },
  };
}

function requiredIf(condition, name) {
  // In dry-run we allow missing sonar creds (we'll use mock/sample data) but still encourage them.
  if (!condition) return env(name, "");
  return required(name);
}

export function assertRunnableConfig(config) {
  if (!config.run.dryRun) {
    required("SONAR_TOKEN");
    required("SONAR_ORGANIZATION");
    required("SONAR_PROJECT_KEY");
  }
}
