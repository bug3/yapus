---
title: memento
description: How memento keeps what the person typed and decided and what the project learned, in the prompt log, the project's memory and the decision record
---

## memento

memento keeps the prompt log, the project's memory and the decision record. `/orchestra:switch off` quiets its hooks but the capture of the decision record, as [orchestra's Commands](/orchestra#commands) list, and its session files go to the [shared state directory](/orchestra#shared-state).

### Prompt Log

The prompt log keeps what the person typed, so a compaction does not lose it. memento writes each prompt, with its time, as one JSON line to the session's file, `.yapus/sessions/<YYYY-MM>/<DD>T<HH-MM-SS>Z_<session id>.jsonl` under the directory the session opened in, named for the UTC time of the session's first prompt. A write to a file in a plan's directory adds a line that names the plan and the file. Right after a compaction it gives the session those prompts back, the newest that fit in 5,400 characters, with the paths of the five newest plans in `.yapus/plans/`.

It creates the sessions directory with a `.gitignore` that keeps it out of git; the person changes that file to keep their prompts in git. `/memento:upgrade` moves the files of an older layout, `.yapus/prompts/` and the plans directly in `.yapus/plans/`, into this one and prints each move.

### Memory

In a project that holds `.yapus/memory`, memento keeps Claude Code's auto memory, which loads in every session, for what every session needs, and every other fact in that directory: `work` for open items, `rules` for how to act in a named situation, `reference` for the rest. Each file starts with a `description` line, and those lines are a directory's index. A write of a new file to auto memory is refused with the order to sort the fact by; a file that says in its frontmatter why every session needs it passes, and so does a write the gate cannot judge. A rule that names a `gh` command or an agent launch as its `event` is given to the session when that call passes orchestra's gate; in a session without orchestra no hook gives it. At the session's start memento names the directories with their counts, lists every other rule by its description, then the person's rules for every project, described under Decision Record, and lists what needs tidying: a work item left unchanged past its limit, a `MEMORY.md` past its line limit, a line or a file it cannot use.

`/memento:organize` creates `.yapus/memory`, with a `.gitignore` that keeps it out of git, and sorts an existing auto memory: it shows the steps and makes them after the person's ok and a backup beside the auto memory directory. The person changes the `.gitignore` to commit the project's memory. Without the directory memento leaves memory alone, but for the list of the person's rules.

### Decision Record

The decision record keeps the person's decisions, so an unattended run can decide as the person did. It is one record for every project on the machine, in `~/.claude/.yapus/decisions/`, under `CLAUDE_CONFIG_DIR` instead of `~/.claude` when that is set, with one file per month, such as `2026-12.jsonl`, and each row naming its project. memento creates the directory with a `.gitignore` that keeps it out of git. A row's id is its month and its number in the month's file, such as `2026-12:4`.

In every session of every project where memento is installed, a hook writes each question box the person answers, at the moment of the answer: the question, the options, the recommended one, the answer and its form, which is the recommended option, another option, a pick with none recommended, or the person's own text; a single pick of one of several recommended options took the recommendation, and a multi-select took it only with the recommended set. The capture has no off switch and runs with orchestra switched off. When it fails, the answer still reaches the main agent; a failure the capture expects, such as a record it cannot write, shows its cause on the person's screen as the hook's system message, and a crash of the program shows nothing. An option counts as recommended when its label ends in `(Recommended)`, Claude Code's own marker, and the session start tells the main agent to mark its recommendation that way in any language. A box the person closes with Esc or answers with "chat about this" writes nothing.

A decision the person types and a correction of the main agent are written by the main agent at once, through the command `claude/memento/decisions/record`, which the session start names with its paths filled in, followed by one of these words:

| Words | Row written |
| --- | --- |
| `decide --question <q> --choice <c> --quote <line>` | a decision the person typed |
| `agree --choice <c> --quote <line>` | the person's ok to an agreement of `/contextus:discussion`, which asks for no rule and which `record search` does not show |
| `correct --choice <c> --quote <line> [--question <q>] [--corrects <id>]` | a correction of the main agent or of an earlier row |
| `confirm <n> --quote <line> [--run <run directory name>]` | the person's `<n> ok` to a run's report |
| `correct <n> --choice <c> --quote <line> [--run <run directory name>]` | the person's `<n> -> <choice>` to a run's report |

Each quote must be part of a line the person typed in the session, as the prompt log holds it, every Unicode space in the quote and the line, such as a no-break space, read as a plain space, and for an answer to a report or a correction by id, a line typed after the row it answers or corrects; the command refuses any other quote. A line typed while orchestra is switched off is not logged and cannot be quoted, and a session that starts switched off is not given the command.

While the person is present the main agent does not search the record; the person's command reads it only to find the row an answer binds to, and the check of `/contextus:discussion` only to find the row of the person's ok and a correction of it. An `/afk` run reads it through its own search, as [Decisions of a Run](/autonomia#decisions-of-a-run) describes, and lists its decisions in its report for the person to answer.

The person answers the decisions and the proposed rules of a run's report by number, in the run's session or a later one:

| The person types | Effect |
| --- | --- |
| `<n> ok` | decision `<n>` confirmed, or rule `<n>` accepted and written |
| `<n> -> <choice>` | decision `<n>` corrected |

A number names a row of the last run of the session the answer is typed in, else of the project's last run, and `--run <run directory name>` names another. The main agent writes the confirmation or the correction with the command above, whose line names the run and the decision it bound to, and writes the file of an accepted rule itself. `<n> ok` to a decision the record does not hold, such as one of a run that ended under an older version, writes nothing.

After a correction, a decision the person typed, or a box answer that left the recommendation, by another option or by the person's own text while one was recommended, the main agent proposes a rule at once; for the box, the capture adds a line to the main agent's context that names the question and the answer's row and asks for the rule. A run proposes its rules in one batch, under "Proposed rules" in its report. A proposal names its place, and the person may change the place when accepting: the project's `.yapus/memory/rules/` for a rule of one project, which the session start, the capture and the command offer, and a run's `record propose` takes, only where that directory exists, or `~/.claude/.yapus/memory/rules/`, under `CLAUDE_CONFIG_DIR` instead of `~/.claude` when that is set, a directory of the same form for a rule of every project. At the session's start memento lists the rules of both by their descriptions, the project's first, also in a project with no `.yapus/memory`; when a rule file of the person's cannot be read, the person's rules are left out with one line that names it, and the project's are still listed.

Limits of the decision record:

- The record holds what the hook sees and what the main agent writes: a question asked in plain text, a decision the main agent does not notice as one and a correction it misses are not written.
- A recommendation marked other than by `(Recommended)` is written as none.
- A quote lifted out of its context passes the command's check, and so does a quote of a prompt that reached the session without the person typing it, such as a scheduled one, when the prompt log holds it like a typed line; not measured.
- Another plugin's hook that answers the box writes its answers as the person's.
- With no configuration directory, or one that is not an absolute path, there is no record directory: the capture writes nothing, and the session start gives no command, each naming the cause. `/afk` does not run either, since the [shared state directory](/orchestra#shared-state) it needs lies under the configuration directory.
- A box whose write fails after another question's row was written keeps that row.

### Commands

| Command | Effect |
| --- | --- |
| `/memento:upgrade` | the `.yapus/` files of an older layout moved into the present one |
| `/memento:organize` | `.yapus/memory` created and the steps that sort the auto memory into it, made after the person's ok |
