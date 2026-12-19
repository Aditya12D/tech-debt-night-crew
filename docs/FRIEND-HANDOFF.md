# Tech-Debt Night Crew — handoff (what’s done + what you need to do)

Status handoff for our Night Shift hackathon project (WeMakeDevs x Sonar x Future AGI).

## 1) What this project is

**Tech-Debt Night Crew** — an overnight tech-debt fixer.

- **SonarQube Cloud** finds real issues in a demo target repo.
- **Omega** (`@future-agi/omega-*`, `defineWorkflow` + `AgentWorkflowRunner`) orchestrates each issue as a checkpointed workflow: `prepare_branch -> apply_fix -> verify_fix -> publish_fix`. Checkpoints are saved after every superstep (`.state/omega-checkpoint.json`) so a kill/resume continues from the last saved step.
- **Tirion** (headless `tirion --prompt @file`) is the agent that actually edits the code.
- The crew runs tests / Sonar checks, then **opens a PR only after verification**. **It never auto-merges.** Risky/security/large issues are skipped (`needs-human`).

Repos / dashboards:
- Submission repo (this repo): https://github.com/Aditya12D/tech-debt-night-crew
- Demo target repo: https://github.com/Aditya12D/nightshift-demo-target
- SonarCloud (submission): https://sonarcloud.io/project/overview?id=Aditya12D_tech-debt-night-crew
- SonarCloud (target): https://sonarcloud.io/project/overview?id=Aditya12D_nightshift-demo-target

## 2) What’s already done (real evidence)

- [x] Both repos public, MIT license, README, no secrets committed (`.env` is gitignored; tokens were rotated after an accidental exposure).
- [x] SonarCloud Quality Gate **OK on `main`** for both projects. (Both have no coverage harness by design, so `sonar.coverage.exclusions` is set explicitly — honest config, not faked coverage.)
- [x] **Real fix PRs (target repo):**
  - PR #1 merged — pinned a GitHub Action to a full SHA (`githubactions:S7637`): https://github.com/Aditya12D/nightshift-demo-target/pull/1
  - PR #2 merged — anchored a super-linear regex (`javascript:S8786`): https://github.com/Aditya12D/nightshift-demo-target/pull/2
  - PR #3 merged (opened by the crew): https://github.com/Aditya12D/nightshift-demo-target/pull/3
  - PR #4 opened by the crew but **closed after human review**: the bot removed a capture group but Sonar still flagged `javascript:S8786`; the correct anchored fix was committed to `main` directly. Honest fail/review story (and the Tirion prompt now includes the rule-specific anchoring guidance). https://github.com/Aditya12D/nightshift-demo-target/pull/4
- [x] **Pull-the-plug / crash-resume proof (deterministic):** `runs/CRASH-RESUME-PROOF.md`. Shows `SIMULATE_CRASH_AT=VERIFYING` (process exits with code 42, like a kill), then restart logs `Found interrupted active job; resuming` and `Resuming Omega workflow from saved checkpoint` at the saved superstep.
- [x] **Demo video draft (<=3 min):** `docs/night-shift-demo.mp4` (built from real fix/crash-resume logs). Generator: `tools/make_demo_video.py`. **Regenerate it after the 6-hour run** so the endurance slide shows the full run.
- [x] Omega repo starred (`future-agi/omega`).
- [x] Feedback drafts: `docs/feedback-drafts.md`. Social drafts (exact handles): `docs/social-posts.md`.

## 3) NOT done yet (needs a clean redo)

- [ ] **6+ hour unattended run log (the real one).** An earlier attempt ran but the machine likely slept/hibernated mid-way (there’s a big gap in the log), so it’s **not trustworthy** as the “worked on its own for 6 hours” proof. **Do this again cleanly** (see step A below). This is the main thing left.

## 4) What YOU need to do now (in order)

### A. Run the clean 6-hour unattended session (REQUIRED, main blocker)
Goal: a single run log showing the crew worked on its own for >= 6 hours.

1. **Use a machine that will NOT sleep/hibernate** (plugged in). Turn sleep/hibernate OFF for the run (Windows: Settings → System → Power → Screen and sleep → set Sleep to *Never* while plugged in; also disable hibernate). Keep the lid open / machine awake.
2. Make sure the target repo is clean and has at least 1-2 small safe issues to fix (or be ready to seed a couple of tiny safe smells like the `javascript:S8786` regex cases in `src/format.js` of the target). Confirm SonarCloud target gate is green before starting.
3. In this repo, confirm `.env` is set for a real run: `RUN_HOURS=6`, `MAX_ISSUES_PER_RUN=10`, `DRY_RUN=false`, `SONAR_PROJECT_KEY=Aditya12D_nightshift-demo-target`, and `SIMULATE_CRASH_AT=` is **blank**. (Do NOT commit `.env`.)
4. Start the run (from this repo):
   ```bat
   cd C:\Users\Aditya Dev Sharma\Desktop\hack
   npm run nightshift
   ```
   (If PowerShell blocks npm, use `cmd /c npm run nightshift`.)
5. Leave it alone. It will poll SonarQube every ~60s. When it finishes it writes:
   - `runs/<runId>.log` and `runs/<runId>.jsonl`
   - `runs/<runId>-morning-report.md` and `runs/<runId>-summary.json`
6. After it finishes: confirm the log spans >= 6 hours with no big sleep gap. Then regenerate the video with that log:
   ```bat
   python tools/make_demo_video.py runs\<runId>.log
   ```
7. Commit & push the evidence (`runs/<runId>.*` and the regenerated `docs/night-shift-demo.mp4`).

Notes:
- The crew **never auto-merges**. If it opens PRs during the run, review them and merge manually only after their `sonar` check is green.
- If a new issue appears it will fix it; if the queue is empty it just keeps polling (that’s fine — the log still proves it ran unattended).

### B. Submit the required feedback form (required)
- The hackathon requires a short Tirion + Omega feedback form. **No public URL** — it’s linked from the logged-in WeMakeDevs **project/submission page** for Night Shift.
- Copy/paste from `docs/feedback-drafts.md` and submit. Keep a screenshot/confirmation.

### C. Post on X and LinkedIn (bonus prize)
- Post from your own accounts using `docs/social-posts.md` (exact tags/handles):
  - X: tag `@WeMakeDevs`, `@SonarSource`, `@FutureAGI_`
  - LinkedIn: tag Sonar, Future AGI, WeMakeDevs company pages
- **Save the live post URLs** — you must add them to the submission.

### D. Final submission on WeMakeDevs (before deadline)
Deadline: **Wed 23 Dec 2026, 11:59 PM IST**. On the WeMakeDevs Night Shift project/submission page add:
- Public repo: https://github.com/Aditya12D/tech-debt-night-crew
- SonarQube project link (target, gate passing on main): https://sonarcloud.io/project/overview?id=Aditya12D_nightshift-demo-target
- Demo video: `docs/night-shift-demo.mp4` (<= 3 min)
- 6+ hour run log evidence: `runs/<runId>.log` + morning report (from step A)
- Pull-the-plug proof: `runs/CRASH-RESUME-PROOF.md` (also shown in the video)
- Feedback form: submitted (step B)
- X + LinkedIn post URLs (step C)

## 5) Safety / hygiene (important)

- **Never commit `.env` or any token.** `.env` is gitignored. `.state/` is runtime-only.
- The Sonar token was rotated once during this project; if a token is ever exposed again, rotate in SonarCloud -> update `SONAR_TOKEN` GitHub secret in BOTH repos -> update local `.env` -> revoke old token.
- The crew only touches “safe” issues and never pushes broken code to `main` / never auto-merges.

## 6) How to re-run / demo

```bat
cd C:\Users\Aditya Dev Sharma\Desktop\hack
npm run nightshift            :: real run (6h window)
npm run dry-run               :: safe demo, no push/PR
node src/index.mjs status
node src/index.mjs report --run <runId>
```

Deterministic crash/resume demo (Windows):
```bat
set SIMULATE_CRASH_AT=VERIFYING&& node src/index.mjs run --dry-run
node src/index.mjs run --dry-run
```

If anything fails on Windows because of PowerShell script policy, use `cmd /c npm ...`.

## 7) Where to look in the code

- `src/index.mjs` — CLI / run loop
- `src/crew.mjs` — Omega workflow + checkpointing + tools
- `src/tirion.mjs` — Tirion headless invocation
- `src/sonar.mjs` — SonarQube client + safe-issue filter
- `src/report.mjs` — morning report
- `runs/` — evidence logs/reports
- `docs/feedback-drafts.md`, `docs/social-posts.md` — submission copy
