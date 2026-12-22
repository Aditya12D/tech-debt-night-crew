# Demo video script (target 2:50, hard limit 3:00)

> **Final cut (22 Dec, 2:56).** Two scenes now use real terminal recordings from `runs/recordings/`:
> a new scene after "The problem" shows Tirion's TUI building the Slack/Discord report feature (PR #5) as a
> time-lapse, with SonarCloud's S5145 catch; and "Pull the plug" is now the live 22 Dec test (kill -9 during
> `verify_fix`, same command, resume without re-running Tirion, PR #13), ending on 19 Dec's killed Tirion session.
> Narration lives in the video project's `narration.json`; the scenes below are the original outline.

The rules say the video must show **Tirion working on the code, the agents at work, and the
pull-the-plug test**. Judges score clarity (10 pts), but the video is also where they see
Tirion + SonarQube (25), Omega (25), how the two work together (20) and "would a real team
leave this running" (20). Every scene below maps to one of those.

Voiceover is ~330 words, about 2:15 of speech at a calm pace, which leaves room for pauses.

---

## Scene 1 · 0:00–0:15 · The problem

**Screen:** SonarCloud → `nightshift-demo-target` → Issues. Seven open code smells, all in
`src/orders.js`.

**Voiceover:**
> Every codebase has a SonarQube backlog: small issues that are easy to fix and never get
> fixed. Tech-Debt Night Crew fixes them overnight while the team sleeps, and it only ever
> opens pull requests.

## Scene 2 · 0:15–0:35 · How it works

**Screen:** README "What it does" list, then `src/crew.mjs` → `buildIssueWorkflow()` with the
four `toolStep` lines (prepare_branch, apply_fix, verify_fix, publish_pr) highlighted.

**Voiceover:**
> Omega runs the crew as one workflow per issue. Scout pulls safe issues from SonarQube Cloud.
> Fixer hands each one to Tirion, headless. Verifier runs the tests. Publisher opens a pull
> request and never merges. Omega saves a checkpoint after every step, so a crash resumes
> where it stopped.

## Scene 3 · 0:35–1:15 · The crew at work (tonight's real run)

**Screen:** Terminal, `runs/nightshift-20261219T101200Z.log`. Scroll from
`SonarQube issues fetched {"count":7}` through `Invoking Tirion headlessly`,
`Tirion finished {"durationMs":11173}`, `PR ready … /pull/6`, down to `PR ready … /pull/11`
at 10:16:15Z. Then, in the target repo, run `tirion sessions list`: one completed Tirion
session per issue, each on its own `nightshift/fix-…` branch, provider `google`.

**Voiceover:**
> This is the real shift that started at 3:42 this afternoon. Scout found seven issues. For
> each one the crew makes a branch, Tirion, running on the free Gemini Flash-Lite model,
> makes the smallest fix, the tests run, and a pull request opens. Six fixes in four minutes.
> Tirion's own history shows one session per issue, each on its own branch.

## Scene 4 · 1:15–1:35 · One fix, up close

**Screen:** GitHub PR #7 (S7737, the most interesting diff). Show the 3-line diff, then the
PR body (Sonar rule, file and line, verification JSON), then the green `sonar` check.

**Voiceover:**
> Each pull request names the Sonar rule, the exact line, and what verification ran.
> SonarQube scans every pull request, and all of them pass. Nothing reaches main without a
> human.

## Scene 5 · 1:35–2:10 · Pull the plug (record separately, see below)

**Screen:** Terminal, `npm run nightshift`. Wait for `Invoking Tirion headlessly`, then close
the Terminal window with the red button → Terminate. Open a new window, run the same command.
Highlight these lines as they appear:
- `Resuming interrupted shift`
- `Found interrupted active job; resuming {"step":"PATCHING"}`
- `Resuming Omega workflow from saved checkpoint {"completed":["input","prepare_branch"],"next":["apply_fix"]}`
- `PR ready`

**Voiceover:**
> Now we pull the plug, mid-fix, while Tirion is working. … Same command again. The crew
> finds the interrupted job, Omega loads the saved checkpoint, and it carries on from the fix
> step. The branch isn't recreated, finished steps don't run twice, and the pull request
> still opens.

## Scene 6 · 2:10–2:35 · The morning

**Screen:** `runs/nightshift-20261219T101200Z-morning-report.md`: the "On watch from … to …
(6.x h)" line, Sonar polls, Tirion invocations, Omega checkpoints, PR list. Then GitHub:
the merged PRs. Then SonarCloud `main`: 0 open issues, Quality Gate **Passed**; finish on the
submission project's gate, also **Passed**.

**Voiceover:**
> Six hours later it writes the morning report: how long it kept watch, every pull request,
> and anything that needs a human. We review and merge, and SonarQube confirms it: seven
> issues down to zero, quality gate passed.

*(If the PRs aren't merged before recording, say instead: "We review and merge in the
morning; SonarQube scanned every fix and the quality gate stays green.")*

## Scene 6b · The crew fixes itself (added 20 Dec, final cut 2:51)

**Screen:** the four PRs the crew opened on this repo (`runs/nightshift-20261220T080705Z.*`),
each with tests ✓; SonarCloud ✓ on #1–#3 and ✕ on #4. Then that shift's morning report:
the headline, "What went wrong" and "Do not merge PR #4". Then the outcome: #1 and #4 merged
after review, #2 and #3 closed as duplicates, SonarCloud 0 open issues.

**Voiceover:**
> Then we pointed the crew at its own repo. SonarQube found four slow regular expressions in
> our code, and Tirion opened four pull requests. All four passed the tests. SonarQube failed
> one. So the morning report now checks every pull request, and here it says: do not merge.
> In review we fixed it, closed two duplicates and merged the rest. Zero open issues.

## Scene 7 · 2:35–2:50 · Why a team would leave it running

**Screen:** title card, one line at a time:
PR-only · tests gate every fix · failures go to a human · resumes after a crash · one log per night

**Voiceover:**
> Pull requests only. Tests gate every fix. Failures go to a human, not to main. And if the
> machine dies, it picks up where it left off. Tirion fixes, Omega remembers, SonarQube
> keeps score.

**End card (2:50–2:55):** `github.com/Aditya12D/tech-debt-night-crew`

---

## Before recording

1. **Wait for the 6-hour run to finish** (about 21:42 IST, 19 Dec). Don't start any other crew
   run before then: a second `npm run nightshift` during the shift resumes the same shift.
2. **Pull-the-plug needs a fresh issue.** All seven seeded issues already have PRs, so seed one
   more small issue on the target's `main`, wait for SonarCloud to list it, then record Scene 5.
   Tirion takes 10–75 s per fix, which is enough time to close the window after
   `Invoking Tirion headlessly` appears.
3. **Capture Scene 1 before merging anything**: it needs the seven open issues.
4. **Merge for Scene 6** (optional): merge PRs #5–#11 and the pull-the-plug PR one by one, wait
   for the `main` scan, then capture 0 open issues.
5. **README:** the rules require listing every AI tool besides Tirion. Add Claude Code (used
   for the reliability fixes and setup) before submitting.

## Recording tips

- macOS: Cmd+Shift+5 → Record Selected Portion, 1920×1080. Record each scene as its own clip
  and cut them together; re-record a scene rather than the whole video.
- Terminal font 18 pt+, dark theme, window filling the frame. Turn on Do Not Disturb.
- **Never show secrets:** don't open `.env`, and run `clear` before recording so earlier
  commands aren't on screen.
- Record the voiceover separately and lay it over the clips; it's easier to hit 3:00.
- `tools/make_demo_video.py` can render a slide-style video straight from a run log if you
  need a fallback, but a real screen recording is more convincing.
