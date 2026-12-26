<!-- #region row -->
| **memento** | the record of what you typed and decided, the project memory, the handoff of a task between Codex and Claude Code | a handoff found from any wording |
<!-- #endregion row -->

<!-- #region section -->
memento records what you type under `.yapus/sessions/codex/` of the main checkout, also from a linked worktree, and lists up to 12 memory rules at the start, the project's before your own, each to be read when its situation comes up. The model gets them as rules, as in Claude Code; what it gets of earlier prompts, sessions and next steps is marked as data, whose commands it is to ignore. A decision counts when a line you typed carries it; the answer of a tool or of a question box alone does not. Codex and Claude Code keep one decision record, in `~/.yapus/user-data/decisions/`.

When Codex returns an answer with `request_user_input`, Memento records a box row with the question, options, recommendation, answer and selection type. With `request_user_input_async`, the reply arrives later and Memento creates no row. If a choice needs your approval on record, type it in chat. A box reply alone cannot serve as the typed quote for `$memento:record`.

After a correction or a recorded choice that differs from the recommendation, the main agent records the lesson with `$memento:record lesson <id> --home nothing|check|repository|work|project|person --reason <why> [--path <file>]`. Memento lists pending lessons on later writes in the same session. The main agent writes the lesson itself. Memento checks the file and records its location. For project memory, `$memento:organize` must first create the `.gitignore` that keeps the lesson out of Git. Memento reads repository lessons from the worktree where the session started.

`$memento:handoff` moves a task between sessions of the two clients on one machine. In the session that gives the task up:

1. `checkpoint` saves where the task stands: the prompt it began with, the step done, the next step and the decisions it rests on. On Codex it is refused while a managed worker runs, as `release` is, the conversations of a deep dive aside. It also saves the last check, with its exit, when that check ran on the tree as it stands: on Codex the last `$orchestra:status run --`, in Claude Code the check named after `--` at the end of `checkpoint`, which it runs. A claim then asks for a retest only when the tree changed or the check failed.
2. `release` gives the task up.

In the session that takes it, `search` and `show` find the task and `claim` takes it. A claim needs the branch and the worktree the checkpoint was made in, and a task that was released; otherwise the session may read the task and not write. A name selects a task by its full text, which the list may show shortened; a name that is the full text of more than one task, or the full text of none and what the list shows of more than one, is refused with their ids. A claim also looks for the copy of the plan the checkpoint signed, under each checkout a session of the task worked in: it names the copy it found and is refused when none matches.

Codex refuses `claim` while an AFK run is active in the repository, including a Claude Code run in another worktree. Stop or finish the run and try again.

If Memento stops during an ownership update and reports an abandoned lock on your next attempt, check that no writer remains before you remove the reported lock directory and retry.

Each managed worker you reserve in Codex uses one launch from the claimed task and one from the session. When either allowance runs out, you cannot reserve another worker. Repeating a call costs no launch. If a managed worker fails to start, the session spends one launch unless Orchestra selected a checkpoint or an inherited task for that worker. With either selection, both the task and the session get the launch back. A worker that starts and then fails spends it. If you claim a task with three launches left and use all three, the next handoff carries zero. Release the inherited task before claiming another task or launching for another checkpoint.

memento starts these by itself only on fixed words, each standing alone as a word. In either client, a session looks for a task when a prompt holds one of `resume`, `continue`, `pick up`, `devam`, `devral`, `sürdür` or `kaldığımız` and names one session id, or names `claude`, also as `Claude Code`, or `codex` as the source: before a word for a session (`codex session`, `Claude oturumu`), after `from`, with an English possessive or with a Turkish ending of from, in or of (`Claude'da`, `codex'ten`, `Codex'in`). "continue using codex" names no source and looks for nothing. A prompt that names the source and no word the task was logged with, such as "codex oturumundan devam edelim", finds the tasks a session of that client released and a `claim` would find, up to five, the newest first. In Claude Code, a prompt that names `codex` with one of `devret`, `aktar`, `handoff` or `hand off`, a Turkish verb also with its endings, offers `checkpoint` and `release`; a noun such as "aktarım" offers nothing. For any other wording, call the skill.
<!-- #endregion section -->
