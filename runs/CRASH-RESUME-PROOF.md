# Pull-the-plug / resume proof

This is a deterministic demonstration that the crew survives a mid-job process
kill and resumes an Omega workflow from its saved checkpoint instead of
restarting the issue from scratch.

## Reproduction (Windows cmd)

```bat
cd /d C:\Users\Aditya Dev Sharma\Desktop\hack
set DRY_RUN=true
set SONAR_PROJECT_KEY=
set SIMULATE_CRASH_AT=VERIFYING
node src/index.mjs run --dry-run
```

Then, **without** the crash flag:

```bat
set SIMULATE_CRASH_AT=
node src/index.mjs run --dry-run
```

macOS/Linux:

```bash
DRY_RUN=true SONAR_PROJECT_KEY= SIMULATE_CRASH_AT=VERIFYING node src/index.mjs run --dry-run
SONAR_PROJECT_KEY= node src/index.mjs run --dry-run
```

`SIMULATE_CRASH_AT` calls `process.exit(42)` at the chosen step, which is
equivalent to `kill -9` from the orchestrator's point of view: no graceful
shutdown, no cleanup handler.

## Evidence (run `nightshift-20261218T193313Z`, verbatim log lines)

Crash at `VERIFYING`:

```text
[19:33:13.879Z] [EVENT] [omega] checkpoint saved {"phase":"after_superstep","superstep":2,"next":["verify_fix"],"completed":["input","prepare_branch","apply_fix"]}
[19:33:13.882Z] [INFO] [verifier] Verifying fix {"issue":"DRYRUN-SAMPLE-1","dryRun":true}
[19:33:13.885Z] [WARN] [system] SIMULATE_CRASH_AT=VERIFYING triggered - exiting now to simulate pull-the-plug {"step":"VERIFYING"}
```

Restart finds the interrupted job and Omega resumes at the exact checkpoint:

```text
[19:33:39.333Z] [WARN] [system] Found interrupted active job; resuming {"issueKey":"DRYRUN-SAMPLE-1","step":"VERIFYING","branch":"nightshift/fix-DRYRUN-SAMPLE-1"}
[19:33:39.341Z] [INFO] [omega] Resuming Omega workflow from saved checkpoint {"workflowRunId":"workflow_run_9119226f-c2dc-41d2-b306-65c00b13043c","phase":"after_superstep","superstep":2,"next":["verify_fix"],"completed":["input","prepare_branch","apply_fix"]}
[19:33:39.353Z] [INFO] [verifier] Verifying fix {"issue":"DRYRUN-SAMPLE-1","dryRun":true}
[19:33:39.380Z] [INFO] [omega] Workflow finished {"issueKey":"DRYRUN-SAMPLE-1","status":"succeeded"}
```

Note what did **not** happen on resume: the branch was not recreated and
Tirion was not invoked again. The saved state said `input`, `prepare_branch`
and `apply_fix` were already complete, so only `verify_fix`, `publish_pr` and
`final` ran.

## Honest caveat

Omega warns `OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT`: tool calls that ran before the
last interrupt can be re-executed on resume because there is no durable tool
journal. Our tools are designed to be idempotent (deterministic branch names,
`findOpenPr` before create, `markIssue` keyed by issue key), and the crash was
injected after the side-effecting steps in this demo. A production hardening
step would be a durable tool-result store.

Full logs: `runs/nightshift-20261218T193313Z.log` and
`runs/nightshift-20261218T193313Z.jsonl`.
