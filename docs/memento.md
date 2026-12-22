---
title: memento
description: How memento keeps what the person typed and decided and what the project learned, in the prompt log, the project's memory and the decision record
---

## memento

memento keeps the prompt log, the project's memory and the decision record. `/orchestra:switch off` quiets its hooks but the capture of the decision record, as [orchestra's Commands](/orchestra#commands) list, and its session files go to the [shared state directory](/orchestra#shared-state).

### Prompt Log

The prompt log keeps what the person typed, so a compaction does not lose it. memento writes each prompt, with its time, as one JSON line to the session's file, `.yapus/sessions/<harness>/<YYYY-MM>/<DD>T<HH-MM-SS>Z_<session id>.jsonl`, `<harness>` being `claude` under the directory a Claude Code session opened in and `codex` under the main checkout for Codex, whose session id is its thread id, named for the UTC time of the session's first prompt. A write to a file in a plan's directory adds a line that names the plan and the file. Right after a compaction it gives the session those prompts back, the newest that fit in 5,400 characters, with the paths of the five newest plans in `.yapus/plans/`.

It creates the sessions directory with a `.gitignore` that keeps it out of git; the person changes that file to keep their prompts in git. `/memento:upgrade` moves the files of an older layout, `.yapus/prompts/` and the plans directly in `.yapus/plans/`, into this one and prints each move.

### Memory

In a project that holds `.yapus/memory`, memento keeps Claude Code's auto memory, whose `MEMORY.md` loads in every session, for what every session needs, and every other fact in that directory: `work` for open items, `rules` for how to act in a named situation, `reference` for the rest. Each file starts with a `description` line, and those lines are a directory's index. A write of a new file to auto memory is refused with the order to sort the fact by, the order a lesson is sorted by under Decision Record; a file that says in its frontmatter why every session needs it passes, and so does a write the gate cannot judge. A rule of the project's or of the person's that names a `gh` command or an agent launch as its `event` is given to the session when that call passes orchestra's gate, headed `Memory rule <path> applies to this call`, a person's rule under its absolute path; in a session without orchestra no hook gives it. At the session's start memento names the directories with their counts, lists every other rule by its description, then the person's rules for every project without an `event`, described under Decision Record, each group within its share of what the list's 3,000 characters leave after its fixed lines: half for the project's rules, three tenths for the person's and a fifth for what needs tidying, a share a group leaves unused passing to the next. It lists what needs tidying: a work item left unchanged past its limit, a `MEMORY.md` past its line limit, a line or a file it cannot use, a group of rules cut by its share, with the command that lists them all, and the rule descriptions over 150 characters, by their count and the longest.

`/memento:organize` creates `.yapus/memory`, with a `.gitignore` that keeps it out of git, and sorts an existing auto memory: it shows the steps, each with its reason, and makes them after the person's ok and a backup beside the auto memory directory; for a file whose lesson goes to a check, the repository's text or the person's rules, the main agent makes that change after the same ok and the file is removed. `lesson` creates the directory the same way for a lesson of the project or a work item, and from then on the auto memory gate applies in that project. The person changes the `.gitignore` to commit the project's memory. Without the directory memento leaves memory alone, but for the list of the person's rules.

### Decision Record

The decision record keeps the person's decisions, so an unattended run can decide as the person did. It is one record for every project on the machine, in `~/.yapus/user-data/decisions/`, shared with Codex, with one file per month, such as `2026-12.jsonl`, and each row naming its project. memento creates the directory with a `.gitignore` that keeps it out of git. A row's id is its month and its number in the month's file, such as `2026-12:4`.

In every session of every project where memento is installed, a hook writes each question box the person answers, at the moment of the answer: the question, the options, the recommended one, the answer and its form, which is the recommended option, another option, a pick with none recommended, or the person's own text; a single pick of one of several recommended options took the recommendation, and a multi-select took it only with the recommended set. The capture has no off switch and runs with orchestra switched off. When it fails, the answer still reaches the main agent; a failure the capture expects, such as a record it cannot write, shows its cause on the person's screen as the hook's system message, and a crash of the program shows nothing. An option counts as recommended when its label ends in `(Recommended)`, Claude Code's own marker, and the session start tells the main agent to end its recommendation's label with that English marker, whatever the language of the box. A box the person closes with Esc or answers with "chat about this" writes nothing.

A decision the person types and a correction of the main agent are written by the main agent at once, through the command `claude/memento/decisions/record`, which the session start names with its paths filled in, followed by one of these words:

| Words | Row written |
| --- | --- |
| `decide --question <q> --choice <c> --quote <line>` | a decision the person typed, unless it left the main agent's recommendation |
| `agree --choice <c> --quote <line>` | the person's ok to an agreement of `/contextus:discussion`, which asks for no lesson and which `record search` does not show |
| `agree --choice <c> --answer <label>` | the same ok picked in a question box: the label the session's last box was answered with |
| `correct --choice <c> --quote <line> [--question <q>] [--corrects <id>]` | a correction of the main agent or of an earlier row, or a typed answer that left the main agent's recommendation |
| `confirm <n> --quote <line> [--run <run directory name>]` | the person's `<n> ok` to a run's report |
| `correct <n> --choice <c> --quote <line> [--run <run directory name>]` | the person's `<n> -> <choice>` to a run's report |
| `lesson <id> --home nothing\|check\|repository\|work\|project\|person --reason <why> [--path <file>]` | where the lesson of a correction, or of a box answer that left the recommendation, went, with no quote and with `--path` for every home but nothing: a file of the project or, for `check` and `repository`, also one in another worktree of its repository |
| `sorting` | no row, only the steps to sort a lesson |

Each quote must be part of a line the person typed in the session, as the prompt log holds it, every Unicode space in the quote and the line, such as a no-break space, read as a plain space, and for an answer to a report or a correction by id, a line typed after the row it answers or corrects; the command refuses any other quote. An `--answer` must be the answer of the last question box the session answered in Claude Code, as its box row holds it, and the one recommended option of a single-select box, and one box answer gives one ok; the command refuses another option, the person's own text, a box of another session and an answer that already gave an ok. A line typed while orchestra is switched off is not logged and cannot be quoted, and a session that starts switched off is not given the command.

While the person is present the main agent does not search the record; the person's command reads it only to find the row an answer or a lesson binds to and the session's rows still without a lesson, and for an ok picked in a question box the session's last box row and its earlier oks, and the check of `/contextus:discussion` only to find the row of the person's ok and a correction of it. An `/afk` run reads it through its own search, as [Decisions of a Run](/autonomia#decisions-of-a-run) describes, and lists its decisions in its report for the person to answer.

The person answers the decisions of a run's report by number, in the run's session or a later one:

| The person types | Effect |
| --- | --- |
| `<n> ok` | decision `<n>` confirmed |
| `<n> -> <choice>` | decision `<n>` corrected |

A number names a row of the last run of the session the answer is typed in, else of the project's last run, and `--run <run directory name>` names another. The main agent writes the confirmation or the correction with the command above, whose line names the run and the decision it bound to. `<n> ok` to a decision the record does not hold, such as one of a run that ended under an older version, writes nothing.

A lesson is considered only where something was learned. After a correction, `correct` or `correct <n>`, the command's line names the row and the steps to sort its lesson by; a box answer adds nothing in a Claude Code session, while in a Codex session the capture of one that left the recommendation, by another option or by the person's own text while one was recommended, adds the same to the main agent's context. A decision the person typed and an ok to an agreement add nothing. The steps keep a fact with no action to take apart, for the order of Memory. A lesson the main agent writes as "When \<situation>: \<action>", names the first channel that can carry it, in the order a check, a text loaded by its path or task, a rule handed at its call, the list at the session's start, and puts in one place: nowhere, when the repository, git, a rule or the corrected row itself already holds it, it will not recur, obeying it would cost more than the mistake or no channel can carry it; a check; the repository's own text, as its own commit when the task on hand commits to the repository, else as a work item in `.yapus/memory/work/`; the project's `.yapus/memory/rules/`; or, for a lesson that holds beyond the project, the person's `~/.yapus/user-data/rules/`. When a rule already answers a correction, the main agent moves that rule to the next channel that can carry it when the rule had not reached it, and records `nothing` when it had read the rule and not followed it. A new standard, or the first file of a kind the repository lacks, waits as a work item that holds the question, asked in the same message and made when the person agrees. A save to either rules directory is made without asking: it rewrites a rule of the same situation in place, keeps the description within 150 characters and the group within its share of the list at the session's start, and merges or shortens rules until it does, removing one only with the person's ok. The main agent records where the lesson went with `lesson`, which creates `.yapus/memory` with its `.gitignore` for a lesson of the project or a work item where none exists, prints one line the main agent shows the person, such as `Lesson for this project: <description> (<path>)`, and after a save to either rules directory prints what the list at the session's start would then cut; a lesson that went nowhere shows no line, and the record keeps its reason. In Claude Code, a correction prints the steps only when no earlier correction of the session still needs a lesson. While any remain, each later write lists those earlier corrections and names `sorting`, which prints the steps again without writing a row. At the session's start memento lists the rules of both places by their descriptions, the project's first, also in a project with no `.yapus/memory`; when a rule file of the person's cannot be read, the person's rules are left out with one line that names it, and the project's are still listed.

Limits of the decision record:

- The record holds what the hook sees and what the main agent writes: a question asked in plain text, a decision the main agent does not notice as one and a correction it misses are not written.
- A recommendation marked other than by `(Recommended)` is written as none.
- A quote lifted out of its context passes the command's check, and so does a quote of a prompt that reached the session without the person typing it, such as a scheduled one, when the prompt log holds it like a typed line; not measured.
- Another plugin's hook that answers the box writes its answers as the person's.
- When `HOME` is not an absolute path, or `CLAUDE_CONFIG_DIR` is set and is not one, there is no record directory: the capture writes nothing and says that one of the two is at fault, and the session start gives no command and prints a line on the paths that are missing or not absolute. `/afk` does not run either, since the [shared state directory](/orchestra#shared-state) it needs takes its place from the configuration directory and `HOME`.
- A box whose write fails after another question's row was written keeps that row.
- The main agent may merge and shorten the rules of the memory by itself, and removes one only with the person's ok, since git does not keep them; only its texts say so.
- Whether a lesson went to the right place is the main agent's judgment; no check covers it and none was measured.
- In a Codex session `lesson` creates no `.yapus/memory`: a lesson in the project's memory is refused until `$memento:organize` has made it with its `.gitignore`.

### Commands

| Command | Effect |
| --- | --- |
| `/memento:upgrade` | the `.yapus/` files of an older layout moved into the present one |
| `/memento:organize` | `.yapus/memory` created and the steps that sort the auto memory into it, made after the person's ok, with the changes for a lesson that goes to a check, the repository's text or the person's rules |
