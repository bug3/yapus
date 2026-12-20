<!-- #region row -->
| **memento** | the record of what you typed and decided, the project memory, the handoff of a task between Codex and Claude Code | a handoff found from any wording |
<!-- #endregion row -->

<!-- #region section -->
memento records what you type under `.yapus/sessions/codex/` of the main checkout, also from a linked worktree, and lists up to 12 entries of the project memory at the start. A decision counts when a line you typed carries it; the answer of a tool or of a question box alone does not. Codex and Claude Code keep one decision record, in `~/.yapus/user-data/decisions/`.

Each question box you answer is written to that record as a box row, as in Claude Code: the question, the options, the recommended one, your answer and its form. Codex offers the box in Plan mode only. A box answer stays no typed line, so `$memento:record` cannot quote it as your decision or ok. After a correction, or a box answer that left the recommendation, the main agent sorts its lesson by Claude Code's steps and records where it went with `$memento:record lesson <id> --home nothing|check|repository|work|project|person --reason <why> [--path <file>]`; until each such row of the session has a lesson, every later write of `$memento:record` names it again. The lesson's file is the main agent's own write: the command checks it and writes the record alone, so a lesson in the project's memory is refused until `$memento:organize` has given `.yapus/memory` the `.gitignore` that keeps it out of git. A lesson in the repository is read from the worktree the session started in.

`$memento:handoff` moves a task between sessions of the two clients on one machine. In the session that gives the task up:

1. `checkpoint` saves where the task stands: the prompt it began with, the step done, the next step and the decisions it rests on. On Codex it is refused while a managed worker runs, as `release` is, the conversations of a deep dive aside. It also saves the last check, with its exit, when that check ran on the tree as it stands: on Codex the last `$orchestra:status run --`, in Claude Code the check named after `--` at the end of `checkpoint`, which it runs. A claim then asks for a retest only when the tree changed or the check failed.
2. `release` gives the task up.

In the session that takes it, `search` and `show` find the task and `claim` takes it. A claim needs the branch and the worktree the checkpoint was made in, and a task that was released; otherwise the session may read the task and not write. A name selects a task by its full text, which the list may show shortened; a name that is the full text of more than one task, or the full text of none and what the list shows of more than one, is refused with their ids. A claim also looks for the copy of the plan the checkpoint signed, under each checkout a session of the task worked in: it names the copy it found and is refused when none matches.

memento starts these by itself only on fixed words. On Codex, a session looks for a task when a prompt holds one of `resume`, `continue`, `pick up`, `devam`, `devral`, `sürdür` or `kaldığımız` and names `claude`, `codex` or one session id. In Claude Code, memento acts only on a prompt that names `codex`: with one of those words it looks for the task, and with one of `devret`, `aktar`, `handoff` or `hand off` it offers `checkpoint` and `release`. For any other wording, call the skill.
<!-- #endregion section -->
