Follow the run text with these Codex rules, including after a compaction.

- `Bash` is the shell tool, and `/afk` is `$autonomia:afk`.
- The hook accepts `[$autonomia:afk](...)` at the start of a prompt when the link points to `skills/afk/SKILL.md` under the plugin root. No one has verified that the desktop skill picker sends this form.
- Skip `record limit` and `claude -p /usage`. Codex turns off nested Claude sessions for the run. The start program can still check `claude auth status`. Say the weekly limit is unavailable at the start and end.
- Write the person's goals in `finish.json`. Skip `record judge R0` and record revision 0 with `record revise` without waiting for a verdict. Keep the goals through every revision.
- Skip the Claude Code judge launches for revisions `R<n>`, direction reviews `D<n>` and finish items `F<n>`, including launches printed by `record revise`. Codex has no SubagentStop hook for `orchestra:diff-reviewer`. No judge can run past the launch limit. The programs can still write judge rows and diffs. Do not wait for their verdicts. The report leaves the goals unverified.
- Use a command check where one can check the item. For an unjudged review item the Stop hook records an ask. Name the question when you stop and continue work that does not need the answer.
- Answer each direction check with `record direction`. Use the Record command under This run for `record`. After the first row, use `--previous` to say whether you made the change you promised.
- A subagent is an orchestra job. Give its plan row id in `slice` so the Stop hook can name ready rows. Start the rows it names or record why a row waits. A plan named in the Codex prompt log alone does not bind the run. Check the plan named at the handover.
- A blocked stop can tell you to run the finish check. In the `workspace-write` sandbox, that check fails at `git add -A` because `.git` is read-only. The Stop hook runs its own check to decide whether the finish list passes.
- Under the approval policy `never`, when the sandbox rejects a write the run needs, record it with `record decide` and stop the steps that rest on it.
