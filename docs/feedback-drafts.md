# Feedback form drafts (Tirion + Omega)

Paste these into the official feedback forms when you have the links. Keep them concise if the form is short.

## Tirion feedback

**What worked**
- Headless mode (`tirion --prompt @file`) made it practical for an Omega worker to call Tirion like a command.
- Tirion correctly read the SonarQube issue context, edited the target file, ran checks, and committed the fix without a chat session.
- With a free Google Gemini model configured, the full fix finished in about 80 seconds on the clean smoke run.
- Build mode in the TUI (21 Dec, PR #5): it planned a 3-item checklist, read the code, edited 5 files, wrote a test, fixed its own failing test and ran `npm test`. The session lived in the background service, so `tirion --continue` reattached to it after the terminal closed.
- It retried Gemini free-tier rate limits on its own; the task just took longer (12 min for a small feature).

**What broke / was confusing**
- In one earlier real run Tirion produced and committed the fix but the process did not exit cleanly; the wrapper killed it at its timeout, which made the caller initially treat the fix as failed.
- Model/provider setup was the highest-friction part: some free-tier options were unavailable or too small for Tirion's prompt budget.
- On the self-fix shift, one fix passed our local checks but failed SonarCloud's PR gate (PR #4): Tirion left the flagged regex in place and added a new one. Another prompt asked for one exact issue, and Tirion fixed all three similar regexes in the function on every branch, which produced duplicate PRs.
- An anchored regex fix cleared `javascript:S8786` but silently narrowed what the function accepts (`1d2h` became unknown). Only human review caught it.
- PR #5: Tirion's warning logged a webhook's response body, and SonarCloud failed the PR for log injection (`jssecurity:S5145`). The built-in checks did not catch it before the PR. Its new test also wrote fake reports into the repo's `runs/` folder.
- Editing `.env.example` hit the `Edit(.env*)` high-risk rule and needed two confirmations; an example file holds no secrets.
- First run in a terminal that does not report its background colour stops at a theme picker, and in kitty-keyboard mode a plain carriage return did not work as Enter, which matters for scripted use.

**What is missing / would help**
- A clearer headless "job done" exit contract (or explicit detection when the working tree already contains the commit) would make automation more robust.
- A tiny machine-readable result file (status, files changed, commit SHA, tests run) would remove guesswork for orchestrators.
- A headless "verify against SonarQube" step (run the rule on the changed file before exiting) would catch fixes that pass tests but not the rule.
- Run the security (taint) rules locally too: S5145 was only found after the push.
- Let `.env.example` / `.env.sample` through the `.env*` safety rule, or say why it matches.

## Omega feedback

**What worked**
- `defineWorkflow` + `AgentWorkflowRunner` gave a clean, explicit per-issue workflow with four real tools.
- On-disk checkpointing worked: the crash/resume demo picked up from the saved superstep instead of repeating finished steps.
- The workflow stayed deterministic while still allowing an LLM coding agent (Tirion) as a worker.

**What broke / was confusing**
- `OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT` warning: tool calls can re-run after resume because there is no durable tool journal. Our tools are idempotent, but this needs careful design.
- Resume semantics around side effects (push/PR) need documentation: move effects after the last interrupt or record a tool journal.
- The tool journal is wired automatically only with Omega's durable run store. With our own checkpoint saver the warning still appears in the live pull-the-plug run (22 Dec), even though finished steps were not re-run; only the interrupted step was. Docs on attaching a journal to a custom saver would help.

**What is missing / would help**
- A built-in durable tool journal / exactly-once tool-result store for side-effectful workflows.
- A small example of long-running polling plus crash recovery with external CLI workers (like a coding agent) would have saved time.
