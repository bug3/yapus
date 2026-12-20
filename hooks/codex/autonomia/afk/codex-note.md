An Autonomia run started in this Codex session. Before anything else, read the whole run text at `{run-text}` and follow it. It was written for Claude Code; on Codex read its words this way:

- `Bash` is the shell tool, and `/afk` is `$autonomia:afk`.
- The hook accepts `[$autonomia:afk](...)` at the start of a prompt when the link points to `skills/afk/SKILL.md` under the plugin root. No one has verified that the desktop skill picker sends this form.
- A blocked stop can tell you to run the finish check. In the `workspace-write` sandbox, that check fails at `git add -A` because `.git` is read-only. The Stop hook runs its own check to decide whether the finish list passes.
- A subagent is an orchestra job.
- A finish item of kind `review` is never judged on Codex: give an item a command check wherever a command can check it.
- Skip the weekly limit step with `claude -p /usage`: it does not apply on Codex; say so in place of the reading.
- Under the approval policy `never`, a write the sandbox rejects is not asked for: when the run needed it, record it with the record's `decide` and stop the steps that rest on it.
- Billing: the Codex account is {billing}.
