# Feedback form drafts (Tirion + Omega)

Paste these into the official feedback forms when you have the links. Keep them concise if the form is short.

## Tirion feedback

**What worked**
- Headless mode (`tirion --prompt @file`) made it practical for an Omega worker to call Tirion like a command.
- Tirion correctly read the SonarQube issue context, edited the target file, ran checks, and committed the fix without a chat session.
- With a free Google Gemini model configured, the full fix finished in about 80 seconds on the clean smoke run.

**What broke / was confusing**
- In one earlier real run Tirion produced and committed the fix but the process did not exit cleanly; the wrapper killed it at its timeout, which made the caller initially treat the fix as failed.
- Model/provider setup was the highest-friction part: some free-tier options were unavailable or too small for Tirion's prompt budget.
- On the self-fix shift, one fix passed our local checks but failed SonarCloud's PR gate (PR #4): Tirion left the flagged regex in place and added a new one. Another prompt asked for one exact issue, and Tirion fixed all three similar regexes in the function on every branch, which produced duplicate PRs.
- An anchored regex fix cleared `javascript:S8786` but silently narrowed what the function accepts (`1d2h` became unknown). Only human review caught it.

**What is missing / would help**
- A clearer headless "job done" exit contract (or explicit detection when the working tree already contains the commit) would make automation more robust.
- A tiny machine-readable result file (status, files changed, commit SHA, tests run) would remove guesswork for orchestrators.
- A headless "verify against SonarQube" step (run the rule on the changed file before exiting) would catch fixes that pass tests but not the rule.

## Omega feedback

**What worked**
- `defineWorkflow` + `AgentWorkflowRunner` gave a clean, explicit per-issue workflow with four real tools.
- On-disk checkpointing worked: the crash/resume demo picked up from the saved superstep instead of repeating finished steps.
- The workflow stayed deterministic while still allowing an LLM coding agent (Tirion) as a worker.

**What broke / was confusing**
- `OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT` warning: tool calls can re-run after resume because there is no durable tool journal. Our tools are idempotent, but this needs careful design.
- Resume semantics around side effects (push/PR) need documentation: move effects after the last interrupt or record a tool journal.

**What is missing / would help**
- A built-in durable tool journal / exactly-once tool-result store for side-effectful workflows.
- A small example of long-running polling plus crash recovery with external CLI workers (like a coding agent) would have saved time.
