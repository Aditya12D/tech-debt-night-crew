# Tech-Debt Night Crew

> Night Shift hackathon (WeMakeDevs x Sonar x Future AGI) project: an Omega-orchestrated crew that fixes SonarQube tech debt overnight using Tirion, with crash-safe resume and a morning report.

## For judges: the evidence in one table

| Requirement | Where to check |
|---|---|
| Built with Tirion; SonarQube gate passing on `main` (SonarCloud's built-in **Sonar way**, unchanged) | [SonarCloud: this repo](https://sonarcloud.io/project/overview?id=Aditya12D_tech-debt-night-crew) · [SonarCloud: demo target](https://sonarcloud.io/project/overview?id=Aditya12D_nightshift-demo-target) · PR [#5](https://github.com/Aditya12D/tech-debt-night-crew/pull/5): Tirion built the Slack/Discord morning-report feature in one recorded session ([recording, part 1](runs/recordings/2026-12-21-tirion-builds-report-webhook-part1.cast), [part 2](runs/recordings/2026-12-21-tirion-builds-report-webhook-part2.cast)); SonarCloud failed its first version for log injection (`jssecurity:S5145`), it was fixed in review, then merged · Tirion's self-fix PRs [#1](https://github.com/Aditya12D/tech-debt-night-crew/pull/1) and [#4](https://github.com/Aditya12D/tech-debt-night-crew/pull/4) are merged too · every crew PR was written by headless Tirion (`src/tirion.mjs`) |
| Agents on Omega for 6+ hours, unattended | [`runs/nightshift-20261219T101200Z.log`](runs/nightshift-20261219T101200Z.log): 6.01 h, exit 0, 6 fixes, 352 SonarQube polls, 42 Omega checkpoints |
| Pull-the-plug test | **Recorded live, 22 Dec:** [`runs/recordings/2026-12-22-live-pull-the-plug.cast`](runs/recordings/2026-12-22-live-pull-the-plug.cast) (replay it with `asciinema play`) and [`runs/nightshift-20261222T025956Z.log`](runs/nightshift-20261222T025956Z.log): `kill -9` during `verify_fix`, the same command again, resumed from the Omega checkpoint without re-running Tirion's finished fix, PR [#13](https://github.com/Aditya12D/nightshift-demo-target/pull/13) 7 s after the restart · **19 Dec:** [`runs/nightshift-20261219T164448Z.log`](runs/nightshift-20261219T164448Z.log): `kill -9` of node + Tirion mid-fix, resumed, PR [#12](https://github.com/Aditya12D/nightshift-demo-target/pull/12) |
| Morning report | **[Dashboard of every shift](https://aditya12d.github.io/tech-debt-night-crew/)** (with a voice note and the Slack/Discord message) · [`runs/nightshift-20261220T080705Z-morning-report.md`](runs/nightshift-20261220T080705Z-morning-report.md) (current format, owns up to a failed PR) · [6 h shift](runs/nightshift-20261219T101200Z-morning-report.md) · `npm run report` |
| The crew fixed its own repo, and SonarCloud caught Tirion's one bad fix | [`runs/nightshift-20261220T080705Z.log`](runs/nightshift-20261220T080705Z.log) · PRs [#1](https://github.com/Aditya12D/tech-debt-night-crew/pull/1)–[#4](https://github.com/Aditya12D/tech-debt-night-crew/pull/4) ([story](#evidence--submission-links)) |
| Real PRs, never auto-merged | Demo target [#5–#13](https://github.com/Aditya12D/nightshift-demo-target/pulls?q=is%3Apr) |
| Try the pull-the-plug test yourself (no tokens, ~1 min) | `npm ci`, then `SIMULATE_CRASH_AT=VERIFYING RUN_HOURS=0.01 node src/index.mjs run --dry-run` (the crew exits mid-job), then the same command without `SIMULATE_CRASH_AT`: it logs `Found interrupted active job; resuming` and `Resuming Omega workflow from saved checkpoint`. With tokens, kill a real `npm run nightshift` instead ([details](#pull-the-plug-test-crashresume-proof)). `npm run test:smoke` checks the real fix path offline. |

## What it does

A small team of agents runs overnight against a target GitHub repo:

1. **Scout** — fetches open issues from **SonarQube Cloud** and picks a safe, scoped issue (no risky/security-hotspot auto-fixes). It skips an issue whose line an open crew PR already changed, so one fix never becomes several PRs.
2. **Fixer** — creates a deterministic branch (`nightshift/fix-<issueKey>`) and invokes **Tirion headlessly** (`tirion --prompt "..."`) to apply the smallest safe fix.
3. **Verifier** — runs local tests (when available) and checks the SonarQube issue status / quality gate. **No change is published unless verification passes.**
4. **Publisher** — commits, pushes a branch, and opens a PR (never auto-merges). If it can't be verified safely, marks it `needs-human`.
5. **Gate** — waits for SonarCloud to analyse the PR's exact commit (`sonar_gate`, its own Omega step). Only a passing quality gate counts as fixed. A failing gate marks the issue `gate-failed`, posts a "do not merge" comment on the PR, and the crew does not retry it.
6. **Reporter** — writes a morning report (`runs/<runId>-morning-report.md`) with what was fixed, what needs attention, and what failed.

The run is **crash-safe**: Omega workflow checkpoints + local state are persisted to disk after every step. If the process is killed mid-job (the "pull-the-plug" test), restarting resumes from the last saved step instead of repeating finished work.

## How this maps to the hackathon

- **Built with Tirion**: Tirion writes every fix the crew ships (`src/tirion.mjs`), wrote the self-fix PRs merged into this repo (#1, #4), and built the Slack/Discord report feature (PR #5) in a recorded session (`runs/recordings/`).
- **Runs on Omega**: per-issue fix flow is an Omega `defineWorkflow` executed by `AgentWorkflowRunner` with on-disk checkpointing (see `src/crew.mjs`).
- **SonarQube gate**: Scout reads SonarQube issues; Verifier checks issue/gate status; Publisher only publishes verified fixes (see `src/sonar.mjs`, `src/crew.mjs`).
- **6+ hour unattended run**: `RUN_HOURS=6` (default) keeps the crew polling and logging.
- **Pull-the-plug**: kill the process mid-run, start again with the same command — it resumes the active job from the saved checkpoint.

## AI tools used

The hackathon rules ask for every AI tool to be listed. Tirion is the main one.

| Tool | Role |
|---|---|
| **Tirion** (main tool) | Writes every code fix the crew ships. Invoked headlessly once per SonarQube issue (`src/tirion.mjs`), on Google Gemini `gemini-3.5-flash-lite` (free tier). It also built part of this repo: the self-fix PRs #1 and #4, and the `REPORT_WEBHOOK_URL` feature (PR #5, commit `176da85`, session `sess_b263d9ac0b51b8ba`, recorded in `runs/recordings/`). |
| **Claude Code** (Anthropic) | Used during development, not by the running crew: code review of the crew, the reliability fixes in commit `fdc2b46` (fixer gate, leftover stash, child-process handling, shift resume, dry-run state), the offline smoke test, the morning report's SonarCloud PR-gate check, reviewing the self-fix PRs (review commits on #1 and #4), macOS setup for the 6-hour run, seeding the demo target's SonarQube issues ([`0b946fc`](https://github.com/Aditya12D/nightshift-demo-target/commit/0b946fc), [`7ca3fef`](https://github.com/Aditya12D/nightshift-demo-target/commit/7ca3fef)), running and recording the pull-the-plug tests, reviewing Tirion's PR #5 (POST timeout, test isolation, and the S5145 fix SonarCloud asked for), seeding the issue for the live test ([`2b8bbc4`](https://github.com/Aditya12D/nightshift-demo-target/commit/2b8bbc4)), the demo script, and building the demo video (animated with Remotion from the real run logs, plus the two terminal recordings). |
| **Kokoro TTS** (`kokoro-v1.0`, `af_heart` voice, offline) | Voiceover of the demo video only. The video's music and sound effects are generated in code, not by an AI tool. |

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
├── test/              # offline real-path smoke test (fake Tirion, local git remote)
├── docs/              # demo script, feedback + social post drafts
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
- Optional `REPORT_WEBHOOK_URL` (Slack/Discord webhook for morning reports)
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

Checks:

```bash
npm test            # syntax check of every source file (runs in CI)
npm run test:smoke  # offline test of the real fix path: fake Tirion + local git remote, no tokens
```

For the 6-hour unattended run on macOS, keep the Mac plugged in with the lid open and stop it sleeping:

```bash
caffeinate -dimsu npm run nightshift
```

If the process dies mid-shift, run the same command again: it rejoins the same shift (same run id, deadline and log) and resumes any interrupted job from its Omega checkpoint.

The crew will:
- write timestamped logs to `runs/<runId>.jsonl` and `runs/<runId>.log`
- persist state to `.state/state.json` and Omega checkpoints to `.state/omega-checkpoints.jsonl`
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
- Real fix PRs opened by the crew (none merged by the bot):
  - **19 Dec, macOS:** [#5](https://github.com/Aditya12D/nightshift-demo-target/pull/5) from a one-issue test run (`runs/nightshift-20261219T100503Z.*`), then [#6](https://github.com/Aditya12D/nightshift-demo-target/pull/6), [#7](https://github.com/Aditya12D/nightshift-demo-target/pull/7), [#8](https://github.com/Aditya12D/nightshift-demo-target/pull/8), [#9](https://github.com/Aditya12D/nightshift-demo-target/pull/9), [#10](https://github.com/Aditya12D/nightshift-demo-target/pull/10) and [#11](https://github.com/Aditya12D/nightshift-demo-target/pull/11) from the 6-hour run: one per issue seeded in `src/orders.js` (target commit [`0b946fc`](https://github.com/Aditya12D/nightshift-demo-target/commit/0b946fc)), and [#12](https://github.com/Aditya12D/nightshift-demo-target/pull/12) from the pull-the-plug run (issue seeded in [`7ca3fef`](https://github.com/Aditya12D/nightshift-demo-target/commit/7ca3fef)). Every one passed the target's tests and its own SonarCloud PR check.
  - **Earlier runs:** [#1](https://github.com/Aditya12D/nightshift-demo-target/pull/1) (full SHA pin), [#2](https://github.com/Aditya12D/nightshift-demo-target/pull/2) (anchored regex). PR #3 was merged, and PR #4 was closed after human review found the bot's unanchored regex did not actually clear `javascript:S8786`; the correct anchored fix went to `main` directly. This honest failure/review path is part of the demo.
- Unattended 6+ hour run: [`runs/nightshift-20261219T101200Z.log`](runs/nightshift-20261219T101200Z.log) (with `.jsonl`, [`-morning-report.md`](runs/nightshift-20261219T101200Z-morning-report.md), `-summary.json`). **Done: 6.01 h** on a MacBook under `caffeinate`, 2026-12-19T10:12:00Z → 16:12:27Z, exit code 0. It fixed all six open issues in its first four minutes (PRs #6–#11), then kept watching: 352 SonarQube polls, 42 Omega checkpoints, 0 failed, 0 needs-human, quality gate OK at the end.
- Pull-the-plug proof (real kill): [`runs/nightshift-20261219T164448Z.log`](runs/nightshift-20261219T164448Z.log) (with `.jsonl`, [`-morning-report.md`](runs/nightshift-20261219T164448Z-morning-report.md), `-summary.json`). On 19 Dec, about 9 s into Tirion's fix, `kill -9` hit the crew's whole process group (node + tirion) at 16:44:58Z. The same command was restarted at 16:45:01Z and logged `Resuming interrupted shift`, `Found interrupted active job; resuming {"step":"PATCHING"}` and `Resuming Omega workflow from saved checkpoint {"completed":["input","prepare_branch"],"next":["apply_fix"]}`. Tirion finished in 26 s, tests passed, and PR #12 opened at 16:45:47Z. The morning report records `Restarts recovered (pull-the-plug): 1`, and `tirion sessions list` shows the killed session still `running` beside the one that completed the fix. The earlier deterministic test (`SIMULATE_CRASH_AT=VERIFYING`) is in `runs/CRASH-RESUME-PROOF.md`.
- Live pull-the-plug, recorded (22 Dec): [`runs/recordings/2026-12-22-live-pull-the-plug.cast`](runs/recordings/2026-12-22-live-pull-the-plug.cast) with [`runs/nightshift-20261222T025956Z.log`](runs/nightshift-20261222T025956Z.log) (`.jsonl`, [`-morning-report.md`](runs/nightshift-20261222T025956Z-morning-report.md)). One fresh issue was seeded in the demo target ([`2b8bbc4`](https://github.com/Aditya12D/nightshift-demo-target/commit/2b8bbc4); the first try, [`f4b7de5`](https://github.com/Aditya12D/nightshift-demo-target/commit/f4b7de5), used a rule this Sonar profile does not flag). Tirion fixed it in 10 s; `kill -9` hit the crew at 03:00:08Z during `verify_fix`; the same command at 03:00:28Z logged `Resuming Omega workflow from saved checkpoint {"completed":["input","prepare_branch","apply_fix"],"next":["verify_fix"]}`, so Tirion was not run again, and PR [#13](https://github.com/Aditya12D/nightshift-demo-target/pull/13) opened at 03:00:35Z (SonarCloud check passed). Omega printed `OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT`: the interrupted step itself re-runs on resume (finished steps do not), because the crew keeps its own checkpoint file instead of Omega's durable run store. The Mac went to sleep in the shift's last 19 s and the recording terminal closed, ending the process before it wrote its report; the report was generated afterwards with `node src/index.mjs report --run nightshift-20261222T025956Z`.
- Tirion building the crew (21 Dec): PR [#5](https://github.com/Aditya12D/tech-debt-night-crew/pull/5). Tirion wrote commit `176da85` (config, reporter, `.env.example`, README, test) in one Build-mode session, recorded in `runs/recordings/2026-12-21-tirion-builds-report-webhook-part*.cast` (part 2 reattaches to the same session after a confirmation prompt; the Gemini free tier rate-limited it, so it took 12 min). Review added a 10 s POST timeout and kept the test out of `runs/`. SonarCloud then failed the PR: Tirion's warning logged the webhook's response body (`jssecurity:S5145`, log injection). The fix logs only the status code; the PR passed and was merged.
- Self-fix shift (20 Dec): [`runs/nightshift-20261220T080705Z.log`](runs/nightshift-20261220T080705Z.log) (with `.jsonl`, [`-morning-report.md`](runs/nightshift-20261220T080705Z-morning-report.md), `-summary.json`). The crew ran against this repository's own four open `javascript:S8786` issues, and Tirion opened [#1](https://github.com/Aditya12D/tech-debt-night-crew/pull/1)–[#4](https://github.com/Aditya12D/tech-debt-night-crew/pull/4) in about 4 minutes. All four passed the local checks, but SonarCloud failed [#4](https://github.com/Aditya12D/tech-debt-night-crew/pull/4): Tirion had left the flagged regex alone and added a new, risky one. That exposed a gap: the report said "Nothing broke". So the reporter now reads each PR's SonarCloud gate, and this shift's report, regenerated before anyone touched #4, says "Do not merge" for it. Human review (with Claude Code) then found two more things. Tirion had fixed all three `parseEffortMinutes` regexes on every branch, so [#2](https://github.com/Aditya12D/tech-debt-night-crew/pull/2) and [#3](https://github.com/Aditya12D/tech-debt-night-crew/pull/3) were closed as duplicates of #1. And its anchored patterns read `1d2h` as unknown, which let a large issue past the 30-minute cap. Review commits on [#1](https://github.com/Aditya12D/tech-debt-night-crew/pull/1) and [#4](https://github.com/Aditya12D/tech-debt-night-crew/pull/4) fix both. Both PRs passed SonarCloud and were merged on 20 Dec, and SonarCloud now shows 0 open issues for this repository.
- Demo video (2:56): animated from the real logs, PRs and reports above, plus the two real terminal recordings (Tirion building PR #5, and the live pull-the-plug test), with idle waits cut and log replays sped up. Video link: https://www.youtube.com/watch?v=tQpW2s0vFPE . The original screen-recording script is in [`docs/DEMO-SCRIPT.md`](docs/DEMO-SCRIPT.md).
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

At the end of every shift the Reporter leaves four things, all built from the same run log and summary so they never disagree:

- **Markdown report**: `runs/<runId>-morning-report.md`. Its first line sums up the night honestly, and it has "What went wrong" and "Your move" sections.
- **Dashboard**: `runs/dashboard.html`, one page for every shift, with the numbers, the to-do list, what went wrong, and a minute-by-minute timeline of the agents (SonarQube polls, Tirion runs, Omega checkpoints, PRs, plug pulls). GitHub Pages publishes it from `main`: <https://aditya12d.github.io/tech-debt-night-crew/> (`.github/workflows/dashboard.yml`).
- **Voice note**: the ▶ button on the dashboard reads the night's headline and to-do list aloud, using the browser's own speech engine.
- **Slack/Discord message**: set `REPORT_WEBHOOK_URL` (and `REPORT_DASHBOARD_URL`). The message carries the headline, one line per PR ("⛔ Do not merge PR #4 · SonarCloud failed") and a link to that shift on the dashboard.

A PR that fails SonarCloud's check counts as failed, not fixed. PRs that carry the same change are marked "Close", and the timeline labels the quiet hours rather than hiding them.

```bash
npm run report
# or for a specific run:
node src/index.mjs report --run <runId>
# rebuild the dashboard from every shift in runs/
node src/index.mjs dashboard
```

## Safety / trust model

- **Small issues only**: an allowlist of simple rules plus any code smell SonarQube estimates at 30 minutes or less; blocker security issues are skipped (`src/sonar.mjs`).
- **SonarCloud has the last word**: local tests decide whether a PR opens; SonarCloud's gate on that PR decides whether it counts as fixed. The report counts a failed gate as a failure and says "Do not merge".
- **No duplicate PRs**: each PR records the base lines it changed and its patch id; the scout skips issues an open crew PR already rewrote, and the report flags PRs that carry the same diff.
- **Tests gate every fix**: if Tirion fails or the tests fail, nothing is published and the issue is marked needs-human. A hung Tirion is stopped after `TIRION_TIMEOUT_MINUTES`; changes it left still have to pass the tests.
- **No cross-contamination**: edits left behind by a failed issue are stashed (never deleted) before the next branch is created.
- **No auto-merge**: opens a PR/branch only after verification; never pushes broken code to `main`.
- **Idempotent resume**: deterministic branch names per issue; state/checkpoints prevent redoing completed steps.
- **No secrets committed**: use `.env` locally (ignored). See `.env.example`.

## Demo video (<= 3 min)

The submitted video (2:56) is an animated walkthrough built from the real evidence in `runs/`, with two real terminal recordings from `runs/recordings/` (Tirion building PR #5 as a time-lapse, and the live pull-the-plug test with idle time cut): the 6-hour run log, PR #7's diff and check, `tirion sessions list`, the 6-hour morning report, and the self-fix shift with its morning report saying "Do not merge" for the PR SonarCloud failed. Log replays are sped up and labelled as replays. The voiceover is Kokoro TTS, run offline, and the music and sound effects are generated in code. The scene-by-scene script and voiceover outline are in [`docs/DEMO-SCRIPT.md`](docs/DEMO-SCRIPT.md).

A slide-style fallback can be rendered from a run log (requires `Pillow` and `imageio-ffmpeg`; the mp4 is not committed):

```bash
python tools/make_demo_video.py runs/<six-hour-runId>.log
```

## Notes / limitations

- SonarQube issue resolution is authoritative after a scan runs for the branch/PR; the verifier does a best-effort live issue status check.
- Local tests are run only if the target repo has a `package.json` with a `test` script.
- The crew defaults to opening PRs for review rather than merging automatically.
- An issue on `main` stays OPEN in SonarQube until its PR merges, so the verifier records the live Sonar status as a warning: the local tests are the publish gate, and SonarCloud scans every PR. Local tests can pass while that PR gate fails (self-fix PR #4), so the morning report reads every PR's SonarCloud gate and says "Do not merge" when it failed.
- The SonarCloud organization uses the **Sonar way core** profile, where unused-variable rules such as S1481 are not active. The demo target is seeded with rules that are active there (S6861, S7773, S7767, S7737, S6671).
- For `javascript:S8786`, removing a capture group is not enough; the regex must be anchored. Tirion's prompt now includes that rule-specific guidance (commit `1c669f3`). An earlier PR demonstrating the miss was closed rather than merged.
- Coverage is not imported into SonarCloud: `sonar.coverage.exclusions` is set explicitly instead of faking coverage data. The quality gate itself is SonarCloud's built-in **Sonar way**, unchanged. Locally, `node --test --experimental-test-coverage test/report.test.mjs test/sonar.test.mjs test/real-path.smoke.mjs` measures about 74% line coverage of the modules those tests load.

## License

MIT (see `LICENSE`).
