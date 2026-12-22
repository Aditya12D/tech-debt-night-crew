# Terminal recordings

Real terminal sessions, captured byte-for-byte in a pseudo-terminal (asciicast v2). Nothing was edited.
Replay one with `asciinema play <file>`; the demo video shows them with idle waits cut.

| File | What it shows |
|---|---|
| `2026-12-21-tirion-builds-report-webhook-part1.cast` | Tirion's TUI building the `REPORT_WEBHOOK_URL` feature (session `sess_b263d9ac0b51b8ba`, PR #5). Ends at a confirmation prompt for the `.env.example` edit. |
| `2026-12-21-tirion-builds-report-webhook-part2.cast` | The same session, reattached with `tirion --continue`: the edit is confirmed, the test is written and fixed, `npm test` passes. |
| `2026-12-22-live-pull-the-plug.cast` | `RUN_HOURS=0.05 node src/index.mjs run`, `kill -9` of the crew's process group during `verify_fix` (from outside the terminal), then the same command: it resumes from the Omega checkpoint and opens PR #13. Run log: `../nightshift-20261222T025956Z.log`. |

Keys typed into the sessions by the operator: the prompt (as Tirion's first message), `y` to confirm Tirion's edits, `Enter`, and for the restart `Up` then `Enter`.
