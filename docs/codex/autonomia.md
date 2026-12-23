<!-- #region row -->
| **autonomia** | an unattended run started from a typed handover, with Claude Code's guard, finish list, report and undo | Claude Code judges, weekly limit readings, wake after an API error, input typed into a running command |
<!-- #endregion row -->

<!-- #region section -->
`$autonomia:afk` hands a Codex session to the main agent while you are away, as `/afk` does in Claude Code. The run is Claude Code's own: the same programs start it, guard each call, check its finish list, end it and write its report, and the autonomia hooks of Codex hand each event to them and their answers back. Its start refusals, finish list, guard, report, run directory and undo are those of the [Claude Code page](/autonomia#unattended-runs).

| You type | Effect |
| --- | --- |
| `$autonomia:afk <text>` | a run, as `/afk <text>` starts one |
| `--hours <n>` after `$autonomia:afk`, before the text | a time limit of `n` hours, as in Claude Code |
| `--no-nested` | no nested Claude sessions, including hybrid tasks |
| `--api-steps <n>` after `$autonomia:afk`, before the text | the first `n` commands that name an API key let through, as in Claude Code; on an account that is not a ChatGPT sign-in, needed for a start |
| `$autonomia:afk status` | the session's run shown; starts nothing |
| `$autonomia:afk off` | the run ended, with its report |
| `$autonomia:afk undo` | the repository back at the handover of the newest run; typed again, back at the state the last undo replaced |

The hook acts on the line you type before the model reads it. It starts, ends or undoes the run and tells the model what it did. At a start and after a compaction the main agent gets the path of the saved run text, `run.md`, and the Codex rules for following it. The run's state is `~/.yapus/user-data/state/codex/<profile>/yapus/sessions/<thread id>/autonomia/afk.json`, with `<profile>` as in [Role Models](#role-models).

**Goals and direction.** The main agent puts your goals in `finish.json` in your words, with ids `G1` to `Gn`, and records revision 0 with `record revise`. A revision that changes those goals is refused. The report opens with the finish counts, the reason the goals remain unverified and the goals themselves. It also shows the last direction row, reviews, launches by agent type and the absence of weekly readings.

About every 30 minutes the Stop hook checks the finish list before giving the main agent the direction facts. A run that finishes or waits for you gets no direction prompt. The main agent answers with `record direction`. Each answer uses `--spent` to say how many minutes went to each goal and on what, and each one after the first uses `--previous` to say whether the promised change happened.

For a bound plan, the Stop hook reads the plan row ids in the `slice` field of orchestra jobs started since the handover. Once a job names a row, the hook can name ready rows whose dependencies are done and whose files do not overlap work in progress. It names each ready row once. A ready prompt between direction checks needs a launch left. The main agent starts the work or records why it waits.

**Running without a sandbox.** If you start Codex with `--yolo` (`--dangerously-bypass-approvals-and-sandbox`) or `--sandbox danger-full-access`, AFK warns you at the start and keeps its usual checks. Commands can change files outside the project. The guard cannot see everything a script does, and undo may miss those changes. Use `--sandbox workspace-write` to limit where commands can write.

**Starts refused on Codex.** Beside Claude Code's refusals, a start is refused with its reason, and writes nothing, when:

- the latest turn context lacks a recognized sandbox or approval policy;
- the sandbox is `read-only` under the approval policy `never`, which a bare `codex exec` gives: the run could write neither its finish list nor its work;
- a required plugin is inactive, or Codex cannot confirm review of every installed Yapus hook, including ordo when installed;
- Codex is not signed in with ChatGPT and `--api-steps` gives no count above 0: an API key, Amazon Bedrock, Google Cloud, a session signed out and a custom provider with no account all count;
- a Claude Code run of any profile is active in the repository and not past its deadline.

For a sandboxed run through `codex exec`, use `--sandbox workspace-write`. Under the approval policy `never`, Codex asks for no approval. If the sandbox refuses a write the run needs, the main agent records it with `record decide` and stops the steps that depend on it.

**Billing.** The hook asks Codex for the session's account before a start. A ChatGPT sign-in runs as a subscription. Any other account needs `--api-steps <n>`, and the note names the account kind; the run's own requests to the model are then billed to that account, and the count does not bound them: it counts commands, not requests. The guard does not recognize a `codex exec` that a command starts as a nested session.

**The guard.** During a run each tool call that Codex shows a hook (PreToolUse) passes Claude Code's door and guard: a shell command as `Bash`; an `apply_patch` as one write per file it adds, changes, deletes or moves, refused when the guard refuses any of them or cannot read its paths; `request_user_input` and `request_user_input_async` as the question box, refused after their questions are recorded; any other tool, an MCP tool among them, by its name. Under the approval policy `on-request`, an approval Codex would ask you for (PermissionRequest) gets the same guard's answer. A write outside the run's work tree is copied first and runs, as in Claude Code; a write into the run's files, autonomia's state, the installed plugins or a credentials place is refused or skipped. Outside a run the hooks answer nothing. A guard hook that cannot run blocks the call in a repository with a Codex run and lets it through elsewhere. When Claude Code's stop program cannot run, the Stop hook blocks up to three consecutive failures per run before the deadline. A successful answer resets that count. A Stop hook that fails in any other way lets the stop through, since Codex sends back every blocked stop with no limit of its own.

**Hybrid tasks.** With [hybrid mode](#hybrid-mode) on, the guard checks a Claude task as a nested session and each named file as a read. Orchestra checks the current subscription before sending any task. The session can read and cancel its own Claude jobs even after switching hybrid off. Other MCP tools keep their usual checks.

**Both clients in one repository.** A Codex run writes `<git common dir>/yapus-codex-afk`, which names its session and deadline, and removes it when the run ends, at a stop, `off` or `undo`. While that file stands, Claude Code refuses `/afk` and `/afk undo` in the repository; a Codex start or undo is refused while a Claude Code run is active there. The next Codex start or undo clears a file whose session's run has ended or whose deadline has passed; a run whose session closed before the run ended stays active until its deadline, and its file blocks Claude Code and a Codex start until then. When no open Codex session has a run in the repository, delete the file `yapus-codex-afk` in the directory `git rev-parse --git-common-dir` prints to let Claude Code start and undo again.

**Limits on Codex**

- If another hook holds the run lock for two seconds, a command can report that the run is busy or the Stop hook can let the run stop without checking the work, so wait for the hook to finish, check `$autonomia:afk status` and retry.
- If the system reuses a stopped hook's process number, the run can stay busy until that process exits, so retry after it exits.
- The hook can skip a damaged decision line without warning, so recover the text from the run's `decisions` directory or a backup before relying on the permanent record.
- If the decision store was unavailable when the hook wrote the report, the report can still say `pending` after a retry succeeds, so type `$autonomia:afk off` in the original session to get the permanent id before starting another run.
- Local `record search` hides unconfirmed model rows, so if a decision you just recorded is missing, read the run's `record.jsonl`.
- Start one client at a time. If Claude Code and Codex start together, each can pass its check before the other publishes its run. Wait for the first start to finish before starting the other client in the same repository.
- The guard can refuse `mcp__yapus_orchestra__start` and `mcp__yapus_orchestra__result` even in an interactive session. The main agent continues permitted work in the same session, records an ask for items that need a worker or independent review and names the rows that wait.
- The hook accepts `[$autonomia:afk](...)` at the start of a prompt when the link points to `skills/afk/SKILL.md` under the plugin root. No one has verified that the desktop skill picker sends this form.
- When the Stop hook blocks a stop, its message can tell the main agent to run the finish check. In the `workspace-write` sandbox, that check fails at `git add -A` because `.git` is read-only. The Stop hook runs its own check to decide whether the finish list passes.
- Codex skips the weekly usage readings. The guard allows nested Claude sessions when the start finds a Claude subscription. Use `$autonomia:afk --no-nested` to turn them off for a run. A run in progress keeps its choice.
- No hook on Codex records a verdict from `orchestra:diff-reviewer`. Codex skips the start check `R0`, revision judges `R<n>`, direction judges `D<n>` and finish judges `F<n>`. No judge gets launches past the limit. The imported programs can still write a judge row and a diff or print a launch. A request without a verdict stays unanswered in the report. A run can finish with its goals unverified.
- When a `review` item has no verdict, the Stop hook uses `record ask` to ask you how to check it. The item stays unjudged. Once all remaining items are asked or held, the run waits for your reply or the deadline.
- The start program looks for a plan in Claude Code's prompt log. A plan named in the Codex log alone does not bind the run. With orchestra off, the run can take a candidate plan by naming one of its acceptance criteria in the finish list. Without a bound plan or a job naming a row, the hook cannot name ready work.
- The Stop hook runs the commands of the finish list outside the session's sandbox. The guard reads each command line, and not what a script it starts does.
- When Codex ends a hook that is still working, at an interrupt or a time limit, the program the hook started goes on to its end. Check `$autonomia:afk status` before you type the next command.
- A patch that names a file outside the work tree and is refused for another file leaves a copy of the first. An undo then writes that copy back, over what you changed in the file since.
- When you undo the run of a session you closed, its last decisions can stay pending in the report.
- Type an undo when nothing else changes the repository: a `git add` or a new run at the same moment can be lost in it.
- A turn that ends on an API error is not started again: Codex has no StopFailure event.
- A stop does not wait for a background task: Codex's Stop input names none.
- Input typed into a running command through `write_stdin` passes no hook, so the guard does not see it: the guard is a guardrail against an honest mistake, not a boundary.
- Orchestra's worker threads are Codex conversations of their own, with their own session id and hooks off, so the run's door does not guard them; a writing worker's patch is guarded when the session applies it with `apply_patch`.
- With or without [`--writable-roots`](#writes-outside-the-project), `record decide` writes to the run's `record.jsonl` and marks the permanent id pending. `record search` reads the run's local `decisions` directory. Stop, `off` and `undo` copy decisions from the log to `~/.yapus/user-data/decisions` as unconfirmed model rows. For corrections, use the permanent id in the report or the answer to `off` or `undo`. If the store is unavailable, the row stays in `record.jsonl` and the next start waits for a retry to succeed.
- In `codex exec`, Codex cancels MCP tool calls, so orchestra's workers fail in such a run.
- A real model finished one unattended run on Codex, a task of one file through `codex exec`, with its report and both undos. A longer run, a run in an interactive session and a stop that sends the model back to work were not seen with a real model.
<!-- #endregion section -->
