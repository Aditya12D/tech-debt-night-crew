# Tech-Debt Night Crew

> Night Shift hackathon (WeMakeDevs x Sonar x Future AGI) project: an Omega-orchestrated crew that fixes SonarQube tech debt overnight using Tirion, with crash-safe resume and a morning report.

## What it does

A small team of agents runs overnight against a target GitHub repo:

1. **Scout** — fetches open issues from **SonarQube Cloud** and picks a safe, scoped issue (no risky/security-hotspot auto-fixes).
2. **Fixer** — creates a deterministic branch (`nightshift/fix-<issueKey>`) and invokes **Tirion headlessly** (`tirion --prompt "..."`) to apply the smallest safe fix.
3. **Verifier** — runs local tests (when available) and checks the SonarQube issue status / quality gate. **No change is published unless verification passes.**
4. **Publisher** — commits, pushes a branch, and opens a PR (never auto-merges). If it can't be verified safely, marks it `needs-human`.
5. **Reporter** — writes a morning report (`runs/<runId>-morning-report.md`) with what was fixed, what needs attention, and what failed.

The run is **crash-safe**: Omega workflow checkpoints + local state are persisted to disk after every step. If the process is killed mid-job (the "pull-the-plug" test), restarting resumes from the last saved step instead of repeating finished work.

## How this maps to the hackathon

- **Built with Tirion**: Tirion is invoked headlessly to produce each code fix (see `src/tirion.mjs`).
- **Runs on Omega**: per-issue fix flow is an Omega `defineWorkflow` executed by `AgentWorkflowRunner` with on-disk checkpointing (see `src/crew.mjs`).
- **SonarQube gate**: Scout reads SonarQube issues; Verifier checks issue/gate status; Publisher only publishes verified fixes (see `src/sonar.mjs`, `src/crew.mjs`).
- **6+ hour unattended run**: `RUN_HOURS=6` (default) keeps the crew polling and logging.
- **Pull-the-plug**: kill the process mid-run, start again with the same command — it resumes the active job from the saved checkpoint.

## Project structure

```text
.
├── src/
│   ├── index.mjs      # CLI entrypoint (run/resume/report/status)
│   ├── crew.mjs       # Omega workflow + checkpointed runner + tools
│   ├── sonar.mjs      # SonarQube Cloud API client + safe-issue filter
│   ├── tirion.mjs     # Tirion headless invocation
│   ├── git.mjs        # git helpers (branch/commit/push)
│   ├── github.mjs     # PR creation via GitHub API
│   ├── state.mjs      # durable job state (atomic JSON)
│   ├── report.mjs     # morning report generator
│   ├── log.mjs        # timestamped JSONL + human logs
│   └── config.mjs     # env/config
├── runs/              # run logs + morning reports (evidence)
├── .state/            # local durable state + Omega checkpoints (runtime)
├── .env.example
└── package.json
```

## Prerequisites

- Node.js **>= 22.18** (Omega requires 22.18+)
- npm
- git
- [Tirion](https://www.tirioncode.com/docs/) installed (`tirion --version`)
- A **public GitHub repo** to clean (the target repo) with SonarQube Cloud connected
- SonarQube Cloud token + project key
- GitHub token (to open PRs)
- A free [Google AI Studio](https://aistudio.google.com/app/apikey) API key for Tirion (recommended; no paid API needed)

## Setup

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Create your env file**
   ```bash
   cp .env.example .env
   # then fill in values
   ```

3. **Prepare the target repo** (the repo the crew will fix)
   - Clone it locally and set `TARGET_REPO_PATH` to that folder.
   - Make sure it is connected to **SonarQube Cloud** and has a passing/known quality gate.
   - Ensure the branch you target (default `main`) exists locally.

4. **Configure a free Tirion model** (recommended)
   - Create a free key at <https://aistudio.google.com/app/apikey> (no card required).
   - Store it in Tirion:
     ```bash
     tirion auth set google
     # paste the key when prompted
     tirion providers refresh --provider google
     ```
   - This project uses `gemini-3.5-flash-lite` as Tirion's default Build model. Verify with:
     ```bash
     tirion --prompt "say hello"
     ```
   - Tirion may print an *estimated* dollar value from reference pricing; the Gemini free tier is not charged. Check actual usage in Google AI Studio.

5. **Connect Tirion to SonarQube** (for the build/demo evidence)
   - In Tirion: `/config vortex` and select the project.

6. **Enable the SonarQube Cloud check on `main`**
   - Import this repository into SonarQube Cloud with the project key
     `Aditya12D_tech-debt-night-crew` and organization `aditya12d`.
   - Add a repository secret named `SONAR_TOKEN` (GitHub Actions reads it in
     `.github/workflows/sonar.yml`). You can set it without printing it:
     ```bash
     gh secret set SONAR_TOKEN --repo Aditya12D/tech-debt-night-crew
     ```
   - Push to `main` and confirm the Quality Gate is **Passed** in SonarQube Cloud.

## Run (overnight)

```bash
# real run (uses SonarQube + Tirion + git push/PR)
npm run nightshift

# dry-run (no Tirion, no push/PR; useful to verify SonarQube connection + logging)
npm run dry-run

# explicit resume (same as run; resumes if an active job/checkpoint exists)
npm run resume
```

The crew will:
- write timestamped logs to `runs/<runId>.jsonl` and `runs/<runId>.log`
- persist state to `.state/state.json` and Omega checkpoints to `.state/omega-checkpoint.json`
- generate `runs/<runId>-morning-report.md` and `runs/<runId>-summary.json`

## Pull-the-plug test (crash/resume proof)

1. Start a run: `npm run nightshift`
2. While it is mid-job (you'll see "Invoking Tirion..." / "Verifying..."), **kill the process** (Ctrl+C or close the terminal).
3. Start it again: `npm run nightshift`
4. Confirm the log shows: `Found interrupted active job; resuming` and `Resuming Omega workflow from saved checkpoint` continuing from the last step (no duplicate finished work).

Record this for the demo video.

### Reproducible demo mode (optional)
For a deterministic demo, you can force a crash at a step:

Windows (PowerShell/cmd):
```bat
set SIMULATE_CRASH_AT=VERIFYING&& node src/index.mjs run --dry-run
node src/index.mjs run --dry-run
```

macOS/Linux:
```bash
SIMULATE_CRASH_AT=VERIFYING node src/index.mjs run --dry-run
node src/index.mjs run --dry-run
```

## Evidence / submission links

- Submission repo: https://github.com/Aditya12D/tech-debt-night-crew
- Demo target repo: https://github.com/Aditya12D/nightshift-demo-target
- SonarCloud (submission): https://sonarcloud.io/project/overview?id=Aditya12D_tech-debt-night-crew
- SonarCloud (target): https://sonarcloud.io/project/overview?id=Aditya12D_nightshift-demo-target
- Real fix PRs: [#1](https://github.com/Aditya12D/nightshift-demo-target/pull/1) (full SHA pin), [#2](https://github.com/Aditya12D/nightshift-demo-target/pull/2) (anchored regex). PR #3 was merged, and PR #4 was closed after human review found the bot's unanchored regex did not actually clear `javascript:S8786`; the correct anchored fix went to `main` directly. This honest failure/review path is part of the demo.
- Pull-the-plug proof: `runs/CRASH-RESUME-PROOF.md` (deterministic `SIMULATE_CRASH_AT=VERIFYING` kill + resume from saved Omega superstep).
- Unattended 6+ hour run log: **PENDING** (needs a clean 6-hour run on a machine that will not sleep/hibernate). After it completes, keep `runs/<runId>.log`, `.jsonl`, `-morning-report.md`, `-summary.json`.
- Demo video: `docs/night-shift-demo.mp4` (draft generated from real fix/crash-resume logs by `tools/make_demo_video.py`; regenerate with the completed 6-hour log before final submission).
- Morning report + summary JSON: `runs/<runId>-morning-report.md` and `runs/<runId>-summary.json` (generated at the end of each run).
- Feedback form drafts: `docs/feedback-drafts.md`. The official form is linked from the logged-in WeMakeDevs submission page; no public URL is published on the hackathon site.
- Social post drafts (with exact sponsor handles): `docs/social-posts.md`.
- Run logs and morning reports are kept in `runs/`; durable state/checkpoints are in `.state/` (runtime-only, not committed).

## Secret hygiene

If a Sonar token is ever pasted into chat or a ticket, rotate it immediately:
1. Generate a replacement token in SonarCloud (**My Account → Security**).
2. Update `SONAR_TOKEN` in both GitHub repositories.
3. Update the local `.env` and revoke the exposed token.

## Morning report

```bash
npm run report
# or for a specific run:
node src/index.mjs report --run <runId>
```

## Safety / trust model

- **Safe-only filter**: skips risky/security-hotspot issues and large refactors by default (`src/sonar.mjs`).
- **No auto-merge**: opens a PR/branch only after verification; never pushes broken code to `main`.
- **Idempotent resume**: deterministic branch names per issue; state/checkpoints prevent redoing completed steps.
- **No secrets committed**: use `.env` locally (ignored). See `.env.example`.

## Demo video script (<= 3 min)

The video in `docs/night-shift-demo.mp4` is generated from the real run logs by
`tools/make_demo_video.py` (requires `Pillow` and `imageio-ffmpeg`):

```bash
python tools/make_demo_video.py runs/<six-hour-runId>.log
```

It renders 1280x720 H.264 at 30 fps and stays under 3 minutes. Re-run it after
the 6+ hour log completes so the endurance slide shows the full wall-clock span.

1. **0:00–0:25** — SonarCloud issue + Quality Gate on `main`.
2. **0:25–1:10** — Start the crew; show the log selecting the issue and invoking Tirion.
3. **1:10–1:30** — Show Tirion's patch/commit and local tests passing.
4. **1:30–2:10** — Pull the plug: trigger/kill mid-step, restart, show `resuming from saved checkpoint`.
5. **2:10–2:45** — Show the opened PR (never merged by the bot) and the morning report.
6. **2:45–3:00** — Show the green Quality Gate and the run log timestamps.

## Notes / limitations

- SonarQube issue resolution is authoritative after a scan runs for the branch/PR; the verifier does a best-effort live issue status check.
- Local tests are run only if the target repo has a `package.json` with a `test` script.
- The crew defaults to opening PRs for review rather than merging automatically.
- For `javascript:S8786`, removing a capture group is not enough; the regex must be anchored. Tirion's prompt now includes that rule-specific guidance (commit `1c669f3`). An earlier PR demonstrating the miss was closed rather than merged.
- Both SonarCloud projects have no coverage harness by design, so `sonar.coverage.exclusions` is set explicitly instead of faking coverage data.

## License

MIT (see `LICENSE`).
