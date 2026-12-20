<!-- #region row -->
| **autonomia** | an unattended run started from a typed handover, with Claude Code's guard, finish list, report and undo | the review items of a finish list, the wake after an API error, a guard on input typed into a running command |
<!-- #endregion row -->

<!-- #region section -->
`$autonomia:afk` hands a Codex session to the main agent while you are away, as `/afk` does in Claude Code. The run is Claude Code's own: the same programs start it, guard each call, check its finish list, end it and write its report, and the autonomia hooks of Codex hand each event to them and their answers back. Its start refusals, finish list, guard, report, run directory and undo are those of the [Claude Code page](/autonomia#unattended-runs).

| You type | Effect |
| --- | --- |
| `$autonomia:afk <text>` | a run, as `/afk <text>` starts one |
| `--hours <n>` after `$autonomia:afk`, before the text | a time limit of `n` hours, as in Claude Code |
| `--api-steps <n>` after `$autonomia:afk`, before the text | the first `n` commands that name an API key let through, as in Claude Code; on an account that is not a ChatGPT sign-in, needed for a start |
| `$autonomia:afk status` | the session's run shown; starts nothing |
| `$autonomia:afk off` | the run ended, with its report |
| `$autonomia:afk undo` | the repository back at the handover of the newest run; typed again, back at the state the last undo replaced |

The hook acts on the line you type before the model reads it: it starts, ends or undoes the run itself and tells the model what it did. After a start the model gets a note in Codex's words and the path of the saved run text, `run.md`, which it reads whole before anything else. The note says that Claude Code's `Bash` is the shell tool, `/afk` is `$autonomia:afk` and subagents are orchestra's managed workers, that a `review` item cannot be judged, and that the run text's first step, reading the weekly limit with `claude -p /usage`, does not apply. After a compaction the session gets the path back. The run's state is `~/.yapus/user-data/state/codex/<profile>/yapus/sessions/<thread id>/autonomia/afk.json`, `<profile>` as in [Role Models](#role-models).

**Starts refused on Codex.** Beside Claude Code's refusals, a start is refused with its reason, and writes nothing, when:

- the session's sandbox is `danger-full-access`, which `--dangerously-bypass-approvals-and-sandbox` also sets, or the hook cannot read the sandbox mode from the session's transcript;
- a plugin autonomia needs is inactive in the session;
- Codex is not signed in with ChatGPT and `--api-steps` gives no count above 0: an API key, Amazon Bedrock, Google Cloud, a session signed out and a custom provider with no account all count;
- a Claude Code run of any profile is active in the repository and not past its deadline.

A start through `codex exec` is not refused. Under the approval policy `never` the run starts with a notice: Codex asks no approval, so none reaches the guard, and when the sandbox refuses a write the run needed, the main agent records it with `record decide` and stops the steps that rest on it.

**Billing.** The hook asks Codex for the session's account before a start. A ChatGPT sign-in runs as a subscription. Any other account needs `--api-steps <n>`, and the note names the account kind; the run's own requests to the model are then billed to that account, and the count does not bound them: it counts commands, not requests. A nested `claude -p` session keeps Claude Code's own billing check; a `codex exec` that a command starts is not known to the guard as a nested session.

**The guard.** During a run each tool call that Codex shows a hook (PreToolUse) passes Claude Code's door and guard: a shell command as `Bash`; an `apply_patch` as one write per file it adds, changes, deletes or moves, refused when the guard refuses any of them or cannot read its paths; `request_user_input` and `request_user_input_async` as the question box, refused after their questions are recorded; any other tool, an MCP tool among them, by its name. Under the approval policy `on-request`, an approval Codex would ask you for (PermissionRequest) gets the same guard's answer. A write outside the run's work tree is copied first and runs, as in Claude Code; a write into the run's files, autonomia's state or a credentials place is refused or skipped. Outside a run the hooks answer nothing. A guard hook that cannot run blocks the call in a repository with a Codex run and lets it through elsewhere. When Claude Code's stop program cannot run, the Stop hook blocks the stop three times in a row and then lets it through; a Stop hook that fails in any other way lets the stop through, since Codex sends back every blocked stop with no limit of its own.

**Both clients in one repository.** A Codex run writes `<git common dir>/yapus-codex-afk`, which names its session and deadline, and removes it when the run ends, at a stop, `off` or `undo`. While that file stands, Claude Code refuses `/afk` and `/afk undo` in the repository; a Codex start or undo is refused while a Claude Code run is active there. The next Codex start or undo clears a file whose session's run has ended or whose deadline has passed; a run whose session closed before the run ended stays active until its deadline, and its file blocks Claude Code and a Codex start until then. When no open Codex session has a run in the repository, delete the file `yapus-codex-afk` in the directory `git rev-parse --git-common-dir` prints to let Claude Code start and undo again.

Limits on Codex:

- The hook accepts `[$autonomia:afk](...)` at the start of a prompt when the link points to `skills/afk/SKILL.md` under the plugin root. No one has verified that the desktop skill picker sends this form.
- When the Stop hook blocks a stop, its message can tell the main agent to run the finish check. In the `workspace-write` sandbox, that check fails at `git add -A` because `.git` is read-only. The Stop hook runs its own check to decide whether the finish list passes.
- A finish item of kind `review` is never judged: Codex has no hook at a subagent's end (SubagentStop) to record the verdict of `orchestra:diff-reviewer`.
- A turn that ends on an API error is not started again: Codex has no StopFailure event.
- A stop does not wait for a background task: Codex's Stop input names none.
- Input typed into a running command through `write_stdin` passes no hook, so the guard does not see it: the guard is a guardrail against an honest mistake, not a boundary.
- Orchestra's worker threads are Codex conversations of their own, with their own session id and hooks off, so the run's door does not guard them; a writing worker's patch is guarded when the session applies it with `apply_patch`.
- `record decide`, run through the shell inside the sandbox, cannot write your decision record under `~/.yapus` ([Writes Outside the Project](#writes-outside-the-project)): in this version a run's decisions stay in its own `record.jsonl` and its report.
- In `codex exec`, Codex cancels MCP tool calls, so orchestra's workers fail in such a run.
- No model has run an unattended run on Codex: scripted tests drive the hooks through the start, the stops, the report and the undos; how a model follows the run text on Codex was not measured.
<!-- #endregion section -->
