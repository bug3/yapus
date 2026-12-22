These Codex rules take precedence over the run instructions below, including after a compaction.

- `Bash` is the shell tool, and `/afk` is `$autonomia:afk`.
- The shell tool has no `run_in_background`, and the Stop hook does not see a command or an orchestra job that still runs. Before you end your turn, wait for each one whose result the finish list needs.
- Skip `record limit` and `claude -p /usage`. Codex turns off nested Claude sessions for the run. The start program can still check `claude auth status`. Say the weekly limit is unavailable at the start and end.
- Write the person's goals in `finish.json`. Skip `record judge R0` and record revision 0 with `record revise` without waiting for a verdict. Keep the goals through every revision.
- Skip the Claude Code judge launches for revisions `R<n>`, direction reviews `D<n>` and finish items `F<n>`, including launches printed by `record revise`. No hook on Codex records the verdict of `orchestra:diff-reviewer`. No judge can run past the launch limit. The programs can still write judge rows and diffs. Do not wait for their verdicts. The report leaves the goals unverified.
- Use a command check where one can check the item. For an unjudged review item the Stop hook records an ask. Continue work that does not need the answer, and name the question when you stop.
- Answer each direction check with `record direction`. Use the Record command under This run for `record`. After the first row, use `--previous` to say whether you made the change you promised.
- `record decide` writes inside the run. The permanent id is pending until a Stop, off or undo hook copies the decision from the run log. Use the permanent id in the report or the hook's answer for corrections. `record search` shows local rows. Do not rely on precedents from other runs or write to the permanent store yourself.
- A subagent is an orchestra job. Give its plan row id in `slice` so the Stop hook can name ready rows. Start the rows it names or record why a row waits. A plan named in the Codex prompt log alone does not bind the run. Check the plan named at the handover.
- If the guard refuses `mcp__yapus_orchestra__start` or `mcp__yapus_orchestra__result`, continue permitted work in this session. Do not retry through another tool or claim a verdict. Use `record ask` on finish items that need a worker or an independent review and report which rows wait.
- A blocked stop can tell you to run the finish check. In the `workspace-write` sandbox, that check fails at `git add -A` because `.git` is read-only. The Stop hook runs its own check to decide whether the finish list passes.
- Under the approval policy `never`, when the sandbox rejects a write the run needs, record it with `record decide` and stop the steps that rest on it.
