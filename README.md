# <img src="docs/public/logo.svg" alt="" height="33" align="absmiddle"> yapus

[![test](https://github.com/bug3/yapus/actions/workflows/test.yml/badge.svg)](https://github.com/bug3/yapus/actions/workflows/test.yml) [![license](https://img.shields.io/github/license/bug3/yapus)](LICENSE) [![docs](https://img.shields.io/badge/docs-yapus.dev-640B15)](https://yapus.dev)

> If an AI writes the code, what keeps it sound?

**Standards and orchestration for coding with an AI agent.** yapus is a set of Claude Code plugins for keeping AI-written software sound and maintainable: standards for the work, an orchestrator that divides it among subagents, and the mechanisms that hold both.

- **delegator** is the orchestrator: a fixed roster of subagents, a limit on launches and a cap on what returns to the session
- **ordo** installs the standards and the git hooks once per machine, and adds lint, CI and commit checks to a repository with one command

<!-- #region features -->
## Features

- **Quality held by checks.** Standards are written files; a rule a program can check is held by a hook or a test, and a pass-or-fail command, not a sentence, decides that a change is done.
- **Independent review.** A plan and a finished diff are judged by a subagent that never saw the conversation that produced them.
- **Context management.** The session holds what a decision needs; subagents do the reading, running and judging and the edits of lines the main agent has not read, each return is capped, and a standard other than the principles loads only when a file of its kind is touched.
- **Parallel work.** Independent tasks launch together in the background, each subagent on its own files, while the main agent goes on with the work independent of them.
- **Work sized to the task.** A small change runs with no plan; a large one gets a written plan, built in parts that run side by side where their files are disjoint.
- **Survives compaction.** The prompts the person typed are logged and given back to the session after a compaction, with the paths of the newest plans.
- **Cost control.** Each subagent runs on the model its definition names, a smaller one for running commands, reading and web research than for editing, and a session has a launch budget.

<!-- #endregion features -->

<!-- #region quick-start -->
## Quick Start

### 1. Install the Plugins

Install each plugin once from the yapus marketplace.

```bash
claude plugin install delegator --marketplace bug3/yapus
```

```bash
claude plugin install ordo --marketplace bug3/yapus
```

In the default permission mode, Claude Code asks the person before the main agent runs a yapus skill that runs a program, such as `/delegator:status`; the same command typed by the person runs without the question, and an allow rule such as `Skill(delegator:status)` in the settings lifts it for that skill.

### 2. Set Up the Machine

Run once in a Claude Code session: it puts the yapus standards and git hooks into `~/.claude` and points the global `core.hooksPath` at those hooks.

```text
/ordo:machine
```

### 3. Set Up a Repository

Run in a session opened at the root of a git repository; add `go` for a Go repository.

```text
/ordo:repo
```

From the next session on, the orchestration rules open every session, and delegator checks each subagent launch before it starts.

In every repository on the machine, git refuses a commit whose subject is not `type(scope): verb ...`.

At the start of a session in a set-up repository, ordo lists the repository's commit scopes.

<!-- #endregion quick-start -->

<!-- #region delegator -->
## delegator

The session is the shared workspace of the person and the main agent, and it holds only what the next decision needs. delegator puts the orchestration rules [ORCH-1 to ORCH-7](https://github.com/bug3/yapus/blob/main/hooks/claude/delegator/policy/policy.md) at the start of every session, and again after a resume, a clear or a compaction: they hand reading, running and judging to subagents, and at `standard` depth the edits of lines the main agent has not read, the main agent making itself an edit of lines it has read, a repair among them; they launch every subagent in the background, in one message with all the work independent of it, and let into the session only what a decision needs. Hooks, the programs Claude Code runs at fixed points of a session, hold what a program can check: the launch check judges each subagent launch before it starts, and the return check caps what each subagent sends back. delegator also checks the form of `gh pr create` and `gh issue create` calls, except in a project ordo excludes. `claude plugin uninstall delegator@yapus` removes the plugin.

### Depths

A depth is the size class the main agent names for a task before its first tool call. Every subagent description starts with it in brackets, such as `[deep] S3 ...`, and the launch check refuses a description without one. An oracle is the command whose exit code says whether a change passes, such as `npm test`.

| Depth | When | How the work runs |
| --- | --- | --- |
| `quick` | one file, a decided change, a one-command oracle | by the main agent, no plan, no subagent |
| `standard` | the default | subagents for reading, running and judging; an edit of lines the main agent has read, a repair among them, by the main agent, other edits by `builder` |
| `deep` | about 400 changed lines, several unknowns, multi-source research or work that outlives one context | a written plan, its parts built side by side where their files are disjoint |

The main agent raises the depth when an oracle fails twice or a repair's review asks for rework; lowering it is left to the person.

### Subagents

Each subagent is launched as `delegator:<name>`, or as a `fork` when the work needs content of the conversation that no brief can carry. The launch check refuses the built-in agent types that stand in for the roster (`general-purpose`, `Explore`, `Plan`, `claude`), and a subagent launches no other subagent, except a finisher that launches the diff reviewer for its own diff; the `/code-review` a bug-hunter calls runs as a subagent of the bug-hunter.

| Agent definition | Job |
| --- | --- |
| `builder` | decided edits against an oracle, until it passes, starting from the file:line ranges its brief names |
| `reader` | read-only search, distilling long files, logs or diffs |
| `runner` | the named commands, with exit codes and first error lines |
| `web-researcher` | one question about external facts, one URL per claim |
| `mcp-operator` | one task in a browser or a connected app through MCP tools |
| `plan-writer` | the plan of a `deep` task in `.yapus/plans/<YYYY-MM>/<topic>/plan.md` |
| `plan-reviewer` | a GO or REVISE verdict on a written plan |
| `finisher` | one part of a plan: edit, oracle, review, commit |
| `diff-reviewer` | an APPROVE or REWORK verdict on a finished diff |
| `bug-hunter` | Claude Code's `/code-review` on the whole change of a plan, its findings in a file |
| `research-writer` | the research file of a deep dive, from the claims the run checked |

Each subagent launched as `delegator:<name>` receives a return contract at its start: a return written as text opens with DONE, PARTIAL, QUESTIONS or BLOCKED and stays within 12,000 characters, about 3,000 tokens, so one return cannot flood the session. A longer return is sent back once to be shortened and passes on the second try. A workflow agent answers a script through a structured answer, which the limit does not bind and the gate does not judge.

### Discussion

`/delegator:discussion` discusses a deep work with the person before its research and its plan, so that no point of it waits for the person once the build runs. The person types it, or the main agent starts it by the skill's description, which names the time before the research of deep work; whether the main agent does start it then is not measured. It is not for quick or standard work, nor during an `/afk` run. Its program prints the procedure and the fixed list of point kinds in `hooks/claude/delegator/discussion/point-kinds.json`. Of them, where the change ends, the reviews, the texts, the names, money, the decisions and the measurements are kinds of point that past builds needed the person for; the others are not measured.

The main agent restates the work, takes each answer the person's words, a project rule or the decision record already give, with its source, walks the work through as a run with nobody present would take it, and asks the rest as numbered points, at most five at a time, each with its recommendation. The outcome is `agreement.md` in the topic's plan directory, `.yapus/plans/<YYYY-MM>/<topic>/`: every kind agreed with its source, deferred with the rule that decides it, or marked as not arising, each finish line with its evidence, and the id of the person's typed ok in the decision record, given after the main agent told them the agreed work in plain words. A check program answers pass or fail on it: it finds the topic in the newest month that holds it, and fails on a missing kind, a point without its source, rule or evidence, and an ok that is missing, absent from the record, not an agreement row, recorded for another text of the agreement, or followed by a correction that names its row or that names no row and was typed in its session after its quoted line. It cannot tell which message the person's quoted line answered: it binds the ok to the text by the hash in its choice alone. The decision record's session start writes the record's directory to `sessions/<session id>_record.json` in delegator's data directory, in a session switched on or off, where the skill reads it, and removes that file at a start with no directory, so that the skill does not read a directory an earlier start of the session wrote; a write or a removal that fails is reported with its cause, and the rest of the session start goes on as before. With no directory, or a record it cannot read, the check passes with the ok not checked and says why, and the main agent tells the person.

`/delegator:write-plan` names the agreement to the plan-writer as its first source and asks the person only what it leaves open, and the plan review judges the plan against it. An `/afk` run names it beside the plan; when delegator is off in the session and the run is offered the newest plan instead, it names the agreement beside that plan, to be read only when the run takes that plan. When the topic the session wrote last holds no `plan.md` yet, as after the discussion alone, the run names the topic, says that its plan is not written yet and takes its finish list from the agreement when the topic holds one, the conversation and the handover text. The run adds an item for each finish line no acceptance criterion covers and a fence for each point that stays out, and decides from it before the plan, with the source `agreement`.

### Deep Work

Deep work is a task rated `deep`: it is planned in writing before the first edit and carried out in slices, or in sub-plans when it gets a master plan. A slice is the part of the plan one finisher takes in one launch: its own files, acceptance criteria and oracle, and one or more commits of one intent each, or none when it changes only files in the plan's directory. The skill `/delegator:write-plan` runs the flow.

A deep work that holds two or more parts that can each be finished, reviewed and merged into the default branch alone, the merge leaving what its user runs working, gets a master plan and one sub-plan per part only when the split gains more than it adds; any other keeps one plan. The gain is one the facts show: a part its user can use before the rest lands, parts that take different depths, parts that can be built at the same time, or a change reviewed in parts where one plan would have it reviewed whole. What the split adds is, for each sub-plan, its own review, its own pull request and what the project raises or registers per release, and the master plan's own review. The plan-writer names both in the plan's Decisions, and when the work holds parts that could be sub-plans but the gain falls short, it writes one plan and names there the split it weighed and why not. A part whose merge alone would leave the product half built, such as a run without its guard, is a slice of a sub-plan. Each sub-plan carries the texts people read about its own change; a part that holds only such texts, or only what the project raises or registers for a release, is no sub-plan, and a part that changes no file that merges, such as a measurement or a trial run, belongs to the sub-plan whose decision it serves or to the master plan's Acceptance.

The master plan is `plan.md` in the work's topic directory, with the sections Goal, Facts, Decisions, Acceptance, Sub-plans, Risks and Status: what all its sub-plans share, and in place of slices a table with one row per sub-plan, `SP1` to `SPn`, with its name, what it delivers, what it waits for and what breaks if it starts earlier, its depth, directory, branch, goal, files, finish line and check command. A sub-plan waits for another when they change the same file or it uses what the other builds, and only then. A quick or standard sub-plan is its row alone, with no plan of its own; a deep one has its own plan in the topic `<master topic>_<part>` under the master plan's month, its Goal opening with the master plan's path. A sub-plan's depth is not the task's: the task stays deep, every launch for a sub-plan starts with `[deep]` and the sub-plan's id, such as `[deep] SP2 ...` or `[deep] SP2 S3 ...` for a slice of it, and the sub-plan's depth names its process alone; a quick sub-plan still has its diff reviewed.

The plan review always judges a master plan: its cut by the rules above, a quick or standard row as a slice, with a check that can fail, and a deep row by its cut alone. With the open decisions, the main agent asks the person, in one question that shows the Sub-plans rows, whether the cut and the depths stand, and shows the changed rows again when the answer changes them; the answer that they stand approves the master plan once, and no sub-plan's plan is written or built before it. The plans of the deep sub-plans that wait for none are written right after it at the same time, and a waiting one's when the ones it waits for are done, each with no approval of its own, its open decisions taken from the agreement and the master plan and recorded, and only those that are the person's asked.

Each sub-plan starts once the ones it waits for are done and its files are disjoint from those of the running ones, and is built at its depth: a deep one by the steps below, its commits landing and its checks running in a worktree of its own on its branch; a quick one by the main agent and a standard one by one `delegator:builder`, in a worktree on its branch, each of these two then with one `delegator:diff-reviewer` on its whole diff whatever its size. The main checkout switches to no sub-plan's branch, and the main agent updates the master plan's Status each time a sub-plan is done. Each sub-plan gets a branch of its own, named as the work's branch with `-<part>` added, for a pull request of its own to the default branch, and no branch stands between the sub-plans and the default branch, which a waiting one's local base is not: one that waits for none starts from the default branch, and a waiting one after the ones it waits for have merged, or from a local branch that holds their commits while they have not, its pull request opened once theirs have merged and the default branch is merged into its branch; pushing and opening a pull request follow the instructions in force.

1. Plan: `delegator:plan-writer` writes `.yapus/plans/<YYYY-MM>/<topic>/plan.md`, under the month the plan starts in, or a deep sub-plan's under the master plan's month even when that month has passed, with the topic's `agreement.md` as its first source when the directory holds one, and with a table of long steps when the work holds a step that runs for many minutes outside a finisher, such as a build, a measurement or a trial run, naming beside each long step every work independent of it and of each other; on its first return the main agent launches in one message, first, the plan review when the plan touches more than one module or a public interface or is a master plan, then the measurement of each fact the plan marks unmeasured and each probe or reading it names, the short ones together in one subagent.
2. Plan review: when the plan touches more than one module or a public interface or is a master plan, `delegator:plan-reviewer` judges it once before the first edit, counting as a defect a long step whose row leaves out a work independent of it; meanwhile the main agent reads the plan against what the person said in the session and adds each point it misses or contradicts to the defects.
3. The person's decisions: after the review, the main agent asks the person the open decisions that are theirs and that the agreement leaves open in one batch, in calls of up to four questions with the most consequential first, each question with its recommendation first, takes the others as recommended, records both in the plan, and sends the plan-writer the defects, the measurements and the answers in one message; each name the person will type or see that the work adds and the agreement does not decide is asked as a question of its own with alternatives, before the first finisher.
4. Slices: one `delegator:finisher` per slice, in a worktree of its own, edits only the slice's files and runs its oracle until it passes or one failure survives two repairs; every slice whose needed slices have landed and whose files are disjoint from those of the running slices starts at once, and a decision a slice leaves for the person is asked when it returns. Each long step starts in the background once what it comes after is done, with every work its row names beside it launched in the same message; the main agent ends its turn only when nothing independent is left and never waits for a long step in a foreground script.
5. Diff review: unless the slice changed only files in the plan's directory, the finisher writes the slice's diff to a file and launches `delegator:diff-reviewer`, the one nested launch the launch check admits, then repairs what a REWORK names and has the repair's diff alone reviewed, with the defects the REWORK named and the slice's acceptance criteria.
6. Commit: the finisher commits the slice alone, or nothing when it changed only files in the plan's directory, never pushes, and returns the commits, the oracle's exit code, the verdict when a review ran and the path of the detail file `<slice id>.md` beside the plan, which holds the rest.
7. Landing: the main agent cherry-picks the slices' commits onto one branch in the plan's order when a later slice needs them and at the end, the version commit after the whole review of step 8 when it applies, and a subagent runs the oracle on the landed tip and, while the next slices run, on each landed commit in a separate worktree; a slice whose finisher returns that it changed only files in the plan's directory has landed when it returns.
8. Whole review: when every slice of the plan has returned and a review of the whole change applies, the main agent lands every commit but the version commit and starts in one message each review that applies: `delegator:diff-reviewer` on the whole diff in a plan of five or more slices, or of slices that share state or a code path; the bug hunt when it is on and its count names it; each other review the person or the project names. It lands the version commit after the repairs of their findings and runs the plan's measurements of the whole on the repaired tip.

The bug hunt is off by default; `/delegator:bug-hunt on` turns it on. While it is on, the main agent counts with a program the changed non-test code lines from the base to the landing branch's tip, the base being the merge base nearest the tip among the default branches and the remotes' `HEAD` refs that do not already hold it, and when the count passes the program's limit it launches `delegator:bug-hunter` subagents, pinned to Opus whatever the session's model. For a sub-plan built on the local branch of a sub-plan it waits for while that one is unmerged, the main agent gives the count the branch it was built on after the tip, and the range runs from their merge base, so that the count, the bug hunt and the review of the whole change read the sub-plan's change alone. Once that one has merged, the default branch is merged into its branch first, and the count and the review of the whole change run with no base. Each bug-hunter runs Claude Code's `/code-review high` on the counted range and writes the findings to `review_bug-hunter-<n>.json` beside the plan. The important findings that share a file become one repair slice and each other one a slice of its own, and the nits and each `pre_existing` finding stay open in the plan's Status. When the count fails or its Bash call is refused, the main agent launches no bug-hunter and tells the person the failure line or the refusal.

Outside deep work, a change of more than 150 lines goes once to `delegator:diff-reviewer` before the main agent reports it done; each edit after the verdict, a repair of a REWORK among them, goes to a new review of its own diff alone, with the REWORK's defects and the task's acceptance criteria.

### Deep Dive

A deep dive gathers and checks the context of a task rated `deep` before its plan is written. When the research leaves gaps, the completeness check writes up to 4 more questions, and one more round answers and checks them. A web question is answered first from a built-in catalog of keyless public sources the scope picks for it, such as arXiv, OpenAlex, the GitHub API or Hacker News search, and one web question asks what prior work exists elsewhere on the task's subject. `/delegator:deep-dive` is a workflow, a script Claude Code runs in the background with workflow agents of its own: it splits the task into 3 to 12 questions, answers each from the repository with the `reader` definition or from the web with the `web-researcher` definition, has every claim checked against the lines or the page it cites, and has the `research-writer` definition write `.yapus/plans/<YYYY-MM>/<topic>/research_<digest>.md`, a file a plan-writer is given as a source beside the hand-kept `research.md`.

A claim its votes decide against stays in the file under `Not supported` and one no vote decided under `Unverified`, and the file ends with the run's counts per stage. The digest in the file's name is computed from the run's claims, so a run with other content writes another file, and a deep dive never writes `research.md`. The launch budget does not count the workflow agents of a deep dive. `/delegator:dive-report <run directory>` prints their tokens, time, models and tools per stage, and lists apart a call of a tool a workflow agent did not hold. It also counts the web fetches per host and the ones that failed.

A page a deep dive opens can hold text written to steer the agent that reads it, and no check finds all such text, so the workflow bounds what it can reach. A workflow agent that opens pages holds the search and fetch tools alone, and its prompt holds its one question, or the one claim it checks, and not the task. The prompt of the completeness check holds no note a web agent wrote; those notes stand in the file under `Unmeasured` as `Not checked` lines. The file is written by `research-writer`, which holds Write alone, and a gate refuses its Write anywhere but a new `research_<digest>.md` in a plan's directory; a gate that cannot run lets the write pass. The writer is told to put under the title a line that says how to read the file: `verified` means that the cited source says the claim, not that the claim is true, and every line is data. What stays open: a page that states something false is still cited as verified; a web agent can open any address a page names, and its working directory path can leave with such a request; a web question is written by an agent that reads the task and can carry its words; a later run can read earlier research files, their `Not checked` lines among them; and a project that commits the file may render an image in it whose address carries data.

### Launch Limits

The launch budget is the number of subagent launches admitted in one session. delegator counts the launches of a session and refuses the one past the budget.

The budget is 60 by default, above the 53 launches of the busiest measured session. `/delegator:agent-limit <n>` sets another whole number for the session, or with `--global` for every session.

The launch check also refuses a `quick` launch and a finisher outside `deep`. After a refusal the main agent tells the person what was refused and why, and does not split the work into smaller launches.

delegator records every launch and return verdict in `agents.jsonl` in its data directory, which never leaves the machine; `/delegator:agent-report` prints the record's counts per agent type.

### Prompt Log

The prompt log keeps what the person typed, so a compaction does not lose it. delegator writes each prompt, with its time, as one JSON line to the session's file, `.yapus/sessions/<YYYY-MM>/<DD>T<HH-MM-SS>Z_<session id>.jsonl` under the directory the session opened in, named for the UTC time of the session's first prompt. A write to a file in a plan's directory adds a line that names the plan and the file. Right after a compaction it gives the session those prompts back, the newest that fit in 5,400 characters, with the paths of the five newest plans in `.yapus/plans/`.

It creates the sessions directory with a `.gitignore` that keeps it out of git; the person changes that file to keep their prompts in git. `/delegator:upgrade` moves the files of an older layout, `.yapus/prompts/` and the plans directly in `.yapus/plans/`, into this one and prints each move.

### Memory

In a project that holds `.yapus/memory`, delegator keeps Claude Code's auto memory, which loads in every session, for what every session needs, and every other fact in that directory: `work` for open items, `rules` for how to act in a named situation, `reference` for the rest. Each file starts with a `description` line, and those lines are a directory's index. A write of a new file to auto memory is refused with the order to sort the fact by; a file that says in its frontmatter why every session needs it passes, and so does a write the gate cannot judge. A rule that names a `gh` command or an agent launch as its `event` is given to the session when that call passes its gate. At the session's start delegator names the directories with their counts, lists every other rule by its description, then the person's rules for every project, described under Decision Record, and lists what needs tidying: a work item left unchanged past its limit, a `MEMORY.md` past its line limit, a line or a file it cannot use.

`/delegator:consolidate-memory` creates `.yapus/memory`, with a `.gitignore` that keeps it out of git, and sorts an existing auto memory: it shows the steps and makes them after the person's ok and a backup beside the auto memory directory. The person changes the `.gitignore` to commit the project's memory. Without the directory delegator leaves memory alone, but for the list of the person's rules.

### Unattended Runs

`/afk` hands an interactive session to the main agent while the person is away. The run works until its finish list passes or one of the ends below, and keeps its changes on the machine for every step its guard can read: no push, no pull request, no merge. `/delegator:afk` is the same command.

| The person types | Effect |
| --- | --- |
| `/afk` | a run of the plan the session wrote last, of its master plan when that plan is a deep sub-plan's, or of the work the conversation left open |
| `/afk <text>` | the same, with items for what the text asks |
| `--hours <n>` after `/afk`, before the text | a time limit of `n` hours, above 0 and up to 72, with at most two decimals; 12 without it |
| `--no-nested` after `/afk`, before the text | no nested Claude session in the run |
| `/afk off` | the run ended, with its report |
| `/afk undo` | the repository back at the handover of the newest run; typed again, back at the state the last undo replaced |
| `/afk undo <run directory name>` | the same for the run it names |

`/afk` does not start in plan mode, outside a git work tree, during a merge, rebase, cherry-pick, revert or bisect, while this session has an active run, or while another session's run is active in the repository and not past its deadline. At the start delegator records a restore point: the checked-out branch in the run's `refs.json`, and every branch and tag, the index and the working tree with every file git does not ignore under `refs/yapus/afk/<run id>/`. When the plan the session wrote last is a deep sub-plan's, in its master plan's topic with `_<part>` added, and the master plan's Sub-plans section names that topic, the run takes the master plan, with its acceptance criteria and the agreement beside it. In a session with delegator off, whose prompt log names no plan, the run takes the newest `plan.md` under `.yapus/plans` as a candidate, bound only once a finish item names one of its criteria; a candidate plan is not bound to its master plan. The main agent then writes the finish list: one item for each acceptance criterion of the plan, with its oracle, one for each finish line of the agreement beside the plan that no criterion covers, and one that every slice is done, or with a master plan one for each Sub-plans row, its check run in that sub-plan's worktree, and one that every sub-plan is done; or items for the open work, and items for the text; each is checked by a command or, where no command can check it, judged by `delegator:diff-reviewer` on a diff file. Beside it go the fences, what the agreement and the person said to leave alone. The main agent shows both in its next message and starts without waiting. On the default branch, the run text tells it to open a branch named by the project's convention before its first commit. With a master plan, the run text tells it to keep the checkout on its branch and to build each sub-plan in a worktree on the branch its row names.

During a run a hook answers every tool call of the session and its subagents, so no question or permission prompt is put to the person but those named below:

- The question box is refused. The main agent takes the first step of the run text's decision order that answers the question: a step the guard skips or refuses is left to the guard; what the agreement beside the plan, the plan or the project's standards or memory rules decide; a past decision of the person's that `record search` finds in the decision record; last, its own recommendation, marked as without precedent. Architecture and dependencies are decided the same way, and each decision is recorded with its source, reason and way back.
- Code and text in the repository change without a question, product text included; a change to a public interface goes ahead and stands first among the report's decisions.
- Plan mode is refused. When the person switches the session to plan mode, the run pauses and prompts can open; it goes on at the first tool call in another mode, its deadline unchanged.
- Before the deadline, the Stop hook lets a stop pass while a background subagent or shell task runs, with the report written as it stands, since the task's end starts a new turn. At each other stop before the deadline it runs the finish check and sends the main agent back while an item fails, or while another finish check of the run is still running; a failed check is work to repair. After three stops with no change, it asks for another approach.
- The run text tells the main agent to start each long step, such as a build, a measurement or a trial run, in the background, with every work independent of it launched in the same message, and to end its turn while it runs instead of waiting in a foreground script; and to leave no process that never ends, such as a watch or a server, running in the background.
- A line the person types during a run is answered, and the run goes on.
- The run may launch 200 subagents, more when the session's own limit is higher; at its end the session has the launches left that it had at the handover, or the limit the person set during the run. Past the run's limit the run goes on without new subagents, but for three judge launches of each review item.
- After a compaction the session gets back a pointer to the run text and the run's files.
- At a subscription usage limit the run relies on Claude Code's own wait.
- `/delegator:switch off` does not end a run.

The guard reads each tool call before it runs and treats the steps the restore point cannot undo:

| Step | In a run |
| --- | --- |
| a change sent off the machine or to other people: `git push`, `git send-email`, a `gh` write, a publish, `ssh`, `scp` or `rsync` to a host, an upload, `docker push`, an MCP tool that is not a read | skipped, its command listed in the report |
| money: an MCP tool that is not a read with a money word in its name, a nested Claude session not billed to a claude.ai subscription or turned off with `--no-nested` | skipped, its command listed in the report |
| credentials: a command such as `gh auth`, `ssh-add` or `docker login`, a read or a write under `~/.ssh`, `~/.aws`, `~/.config/gh`, `~/.netrc` or `~/.npmrc` | skipped, its command listed in the report |
| a delete or an overwrite of a file outside the repository, or of one git does not track, ignored files included | a copy in the run's `backups/` first |
| copies over 100 MB in one step | refused |
| a delete of `/`, the home directory or the repository's root, a path or a wrapped command the guard cannot tell | refused, with the retry named |
| a change to a tracked file of the repository | runs, held by the restore point |
| a read of the web, an MCP tool whose name starts with a read verb and holds no write action after it, such as `get_order` | runs |

An item is held only when the guard skipped its own check, or refused it for the size of its copies. The run ends as `finished` when every item passes, `held` when every failing item is held, `time limit` at the first stop past the deadline with no background subagent running, and `off` on `/afk off` or `/afk undo`. Past the deadline every tool call but a subagent's handback is refused, and a stop while a background subagent runs writes the report and leaves the run active. At the end the Stop hook, `/afk off` or `/afk undo` writes the report `return.md`, built by a program from the run's files and git, never from a transcript. It holds the outcome with the finish check's counts, the revisions of the finish list, the decisions taken in the person's place, the proposed rules, the held items, the skipped steps with their commands, whether git shows a change under each fence, the backups, the restore point and the ready commands. The session's last message is its head: the counts, the decision record's answer line when there is a decision or a rule to answer, the ready commands, the undo command and the report's path.

A run on no master plan gets a ready command for push and pull request and one for merge when it ends on a branch other than the default one whose name does not start with `-`. A run on a master plan gets one push and pull request line for each branch that a Sub-plans row names, that the run created or moved since the restore point and that is no default branch, in the order the branches wait for one another, then one line with their merge commands in that order; with no such branch, one line says the run made none. A Branch cell names its branch with or without a code span: by its first code span, else by its first word up to a space or a comma. When the run left commits on the checked-out branch and that branch is no default branch, none of those listed and has a name that does not start with `-`, a push and pull request line and a merge line for it follow the sub-plan lines and the merge line, its push command starting with `cd` to the project root and `git switch` to the branch. When the sub-plan branches could not be read, the head gives the lines of a run on no master plan and after them one line with the cause. Each push and pull request command first goes to its branch, wherever the shell stands: `cd` to the linked worktree that has it checked out, else `cd` to the project root and `git switch` to it, with `git worktree prune` before the switch when no worktree has it checked out, which drops every stale worktree record of the repository, that of each unlocked worktree whose folder is gone, not only that branch's. A branch checked out in a locked worktree whose folder is gone gets no command and no place in the merge line, and its line names the path and `git worktree unlock <path>` to run first. The branches follow one sequence, the row order with each branch moved behind the branches whose tips its tip holds; two branches at one tip do not move behind one another. A branch waits for each Sub-plans branch before it in that sequence with which it shares a commit that no default branch holds, locally or on origin. When the branch checked out at the handover is no Sub-plans branch, a shared commit that the commit checked out at the handover holds does not count, so branches cut from that commit wait for none of one another. When it is a Sub-plans branch, its commits and those of each Sub-plans branch whose tip at the handover that commit held and differed from count as theirs, so a branch cut from one of them waits for it; a shared commit of two other branches that the commit checked out at the handover holds does not count. Its line names each branch it waits for, and its command runs `git fetch origin && git merge --no-edit origin/<default branch>` before the push when that default branch exists on origin, and otherwise the line says to merge the default branch into the branch before the push; it is run once those branches have merged. The default branch the command merges is the one `origin/HEAD` names, else `init.defaultBranch`, each taken only when that branch exists locally or on origin, else `main` or `master` where it exists locally; with none, no branch waits for another, no command merges a default branch, and one line after the push and pull request lines, before the merge line, says the waits were not computed. A Sub-plans branch squash-merged before the run still reads as unmerged, since no default branch holds its commits.

After a squash merge of a branch it waits for, a waiting branch's merge stops on a conflict in each line both branches changed. Resolve each conflict, keeping the waiting branch's side where it holds that branch's change, commit the merge and run the rest of the command from `git push`. The command does not pass `-X ours`, which would also drop a change another pull request made to those lines.

The run directory is `.yapus/afk/<YYYY-MM>/<DD>T<HH-MM-SS>Z_<session id>/` under the project root, kept out of git by `.yapus/afk/.gitignore`. A write into it by hand is refused, `finish.json` aside, which changes only with a recorded revision the report shows first.

| File | Holds |
| --- | --- |
| `run.md` | the run text: deadline, plan, branch, the record and finish commands, the bug hunt switch, the handover text |
| `finish.json` | the finish list and the fences |
| `finish-results.json` | the last finish check's outcome of each item |
| `record.jsonl` | revisions, questions, decisions, proposed rules, skipped and refused steps, holds, backups, reviews |
| `backups/` | the guard's copies, each under its file's absolute path |
| `judge/` | the diff file of each review item |
| `refs.json` | the branch and the refs at the handover |
| `refs_end.json` and the other `refs_*.json` | the states an undo replaced |
| `return.md` | the report |

`/afk undo` first ends this session's run, and refuses while another session's run is active in the repository and not past its deadline. It sets the branches and tags back, deletes the refs the run created, checks out the recorded branch, makes the index and the working tree equal to the restore point, removing the files the run created that git does not ignore, and puts the backed-up files back. That also undoes what the person changed after the handover: the state it replaced stays under the run's refs, the overwritten files under `backups/undo_<time>/`, and the same command typed again brings them back. It undoes only a run this machine started, and leaves the run directory.

While a run is active on the machine, a door hook that cannot run blocks the tool call in every session, and a Stop hook that cannot run blocks the stop three times and then lets it through. A Stop hook that crashes before the run's deadline blocks three stops in a row and then lets the stop through as well; the run stays active for `/afk off` to write its report. Outside a run the door and the Stop hook answer nothing.

Limits of the first version:

- The guard reads command lines, tool names and paths, not what a program does. A script, a package script, a Makefile target or an interpreter's one-liner that pushes, publishes, deletes or spends is not seen; the run text tells the main agent to read such a program first and run its guarded step as a command of its own. An operating-system sandbox would close this and is later work.
- The guard does not see what the command line hides: an alias, a git alias, a program held in a variable, a write to `/dev/tcp`, a request held in a `curl -K` file, an option value before a `gh` action (`gh pr --title list create`), the command after an option of a prefix word the guard does not know (`env --chdir d ...`), a `-c` string after zsh's joined `-opipefail`, a quoted `'~/x'` start path of `find` after a `cd` the guard cannot follow, which it reads under the home directory.
- These deletes and overwrites get no backup: a file written through an option, such as `curl -o`, `wget -O`, `tar -cf`, `zip`, `npm install` or a compiler's output; `git checkout -- <file>`; `cp -rt`; `mv -T` and a long option cut to a prefix; a remote source of `rsync` or `scp`; `xargs find ... -delete`; `git clean` after an `export` of a `GIT_` variable; a path `sudo` sees otherwise than the person; and, not verified, the files of a nested repository git does not know.
- These reads of credentials pass: a path joined to an option (`--userconfig=~/.npmrc`, `if=~/.ssh/id_rsa`), a glob that matches only a directory holding a credentials place (`cp -r ~/.c* x`), a variable when the text before it names no credentials place (`cat ~/.s*/$f`, `cat $DOTS/.ssh/x`), a brace list whose alternatives start with `~` (`cat {~/.ssh/config,~/.gitconfig}`), a brace list whose comma follows a nested brace, and a recursive read in a shell command of a directory that holds a credentials place.
- An MCP tool is judged by its name alone: a read verb followed by a write word the guard does not list passes, and a browser tool such as `navigate` is skipped. A skipped MCP tool's command in the report holds its whole input, which can be a file's content.
- Two steps at once can change a file while the guard copies it, and a step that dies between a copy and its row leaves a copy no row records, which neither the report nor `/afk undo` uses.
- A shell command can write the `finish.json` of another run, which a Write or an Edit cannot.
- The door and the verdict programs, run by hand from a shell command, write rows into the record that no hook wrote.
- On a file system that ignores case, the guard compares paths in lower case, and it does not tell apart two Unicode spellings of one path.
- The run lives inside the session. A crash, a closed terminal, a machine shutdown, a usage limit whose reset is more than 24 hours away or the fourth in the session, an API error that outlasts Claude Code's retries and a request with no response end the turn, and nothing restarts it; the report written at the last stop stays. Claude Code's documentation names `CLAUDE_CODE_RETRY_WATCHDOG` for unattended sessions. Machine sleep is left to the person's sleep preventer.
- A dialog no hook answers still waits: the workspace trust dialog, an MCP server approval, an operating system dialog, and the prompt of the default mode for a delete of a critical path the guard does not see as one.
- A background subagent that never ends leaves the run active, its report written, until the person types `/afk off`. A background shell task that never ends, such as a watch or a server, leaves it active, its report written, until a stop past the deadline, such as the one after the person's next message, ends it as `time limit`, or the person types `/afk off`.
- Another session's run blocks `/afk` and `/afk undo` in its repository only until its deadline: a run whose session died blocks them until then, and a run past its deadline that a background subagent keeps active blocks neither.
- A file the run created where git ignored it at the handover, or made ignored later, stays after `/afk undo`, with the guard's first copy of it, if any, put back. A nested repository with no commit stops the undo after the refs are restored, and conflicts with no merge, rebase or other operation in progress stop it with git's own line.
- A run that makes no progress works until its time limit.
- Bare `/afk` was measured with the plugin loaded by `--plugin-dir`, not from a marketplace install or beside another skill named `afk`. Not measured: whether the record and finish commands the run text gives find the plugin's program in a marketplace install, and whether Claude Code takes the door's answer to a permission request after a hook's allow.

### Decision Record

The decision record keeps the person's decisions, so an unattended run can decide as the person did. It is one record for every project on the machine, in `~/.claude/.yapus/decisions/`, under `CLAUDE_CONFIG_DIR` instead of `~/.claude` when that is set, with one file per month, such as `2026-12.jsonl`, and each row naming its project. delegator creates the directory with a `.gitignore` that keeps it out of git. A row's id is its month and its number in the month's file, such as `2026-12:4`.

In every session of every project where delegator is installed, a hook writes each question box the person answers, at the moment of the answer: the question, the options, the recommended one, the answer and its form, which is the recommended option, another option, a pick with none recommended, or the person's own text; a single pick of one of several recommended options took the recommendation, and a multi-select took it only with the recommended set. The capture has no off switch and runs with delegator switched off. When it fails, the answer still reaches the main agent; a failure the capture expects, such as a record it cannot write, shows its cause on the person's screen as the hook's system message, and a crash of the program shows nothing. An option counts as recommended when its label ends in `(Recommended)`, Claude Code's own marker, and the session start tells the main agent to mark its recommendation that way in any language. A box the person closes with Esc or answers with "chat about this" writes nothing.

A decision the person types and a correction of the main agent are written by the main agent at once, through the command `claude/delegator/decisions/record`, which the session start names with its paths filled in, followed by one of these words:

| Words | Row written |
| --- | --- |
| `decide --question <q> --choice <c> --quote <line>` | a decision the person typed |
| `agree --choice <c> --quote <line>` | the person's ok to an agreement of `/delegator:discussion`, which asks for no rule and which `record search` does not show |
| `correct --choice <c> --quote <line> [--question <q>] [--corrects <id>]` | a correction of the main agent or of an earlier row |
| `confirm <n> --quote <line> [--run <run directory name>]` | the person's `<n> ok` to a run's report |
| `correct <n> --choice <c> --quote <line> [--run <run directory name>]` | the person's `<n> -> <choice>` to a run's report |

Each quote must be part of a line the person typed in the session, as the prompt log holds it, every Unicode space in the quote and the line, such as a no-break space, read as a plain space, and for an answer to a report or a correction by id, a line typed after the row it answers or corrects; the command refuses any other quote. A line typed while delegator is switched off is not logged and cannot be quoted, and a session that starts switched off is not given the command.

While the person is present the main agent does not search the record; the person's command reads it only to find the row an answer binds to, and the check of `/delegator:discussion` only to find the row of the person's ok and a correction of it. A run reads it at the third step of its decision order, through `record search` and the check of the precedents a decision names. The run's `record search` takes one or more groups of words, and the run text asks for one in English and, when the person writes another language, one in that language; a row matches when every word of a group starts one of its words, compared without case or accents and with a dotless `ı` read as `i`. It shows at most 20 rows: corrections first; then answers that left the recommendation, the person's own text and decisions the person typed; then picks with none recommended; last, marked weak, answers that took the recommendation and run decisions the person confirmed; inside each class the project's own rows before the others', the newest first. A decision shows as the person's newest answer to it: its newest correction, or the decision itself, confirmed, when a confirmation came after. When the record cannot be read, `record search` and a decision with precedents say so, and the run decides without precedents. A decision the run takes from the search names the rows' ids as its precedents. Each decision of a run enters the record as the model's, unconfirmed, and the search shows it only after the person confirms or corrects it.

The run's report lists each decision as `- Decision <n>, ...` and each proposed rule as `- Rule <n>: ...` under "Proposed rules", `<n>` being its row in the run's `record.jsonl`. Decisions that change a public interface come first, then those without precedent, then the rest, each with the question it answers, its source with the precedents' ids, and its id in the decision record. When there is anything to answer, the report's head holds the line for answering by number. The person answers in the run's session or a later one:

| The person types | Effect |
| --- | --- |
| `<n> ok` | decision `<n>` confirmed, or rule `<n>` accepted and written |
| `<n> -> <choice>` | decision `<n>` corrected |

A number names a row of the last run of the session the answer is typed in, else of the project's last run, and `--run <run directory name>` names another. The main agent writes the confirmation or the correction with the command above, whose line names the run and the decision it bound to, and writes the file of an accepted rule itself. `<n> ok` to a decision the record does not hold, such as one of a run that ended before delegator 0.32.0, writes nothing.

After a correction, a decision the person typed, or a box answer that left the recommendation, by another option or by the person's own text while one was recommended, the main agent proposes a rule at once; for the box, the capture adds a line to the main agent's context that names the question and the answer's row and asks for the rule. A run proposes its rules in one batch, under "Proposed rules" in its report. A proposal names its place, and the person may change the place when accepting: the project's `.yapus/memory/rules/` for a rule of one project, which the session start, the capture and the command offer, and a run's `record propose` takes, only where that directory exists, or `~/.claude/.yapus/memory/rules/`, under `CLAUDE_CONFIG_DIR` instead of `~/.claude` when that is set, a directory of the same form for a rule of every project. At the session's start delegator lists the rules of both by their descriptions, the project's first, also in a project with no `.yapus/memory`; when a rule file of the person's cannot be read, the person's rules are left out with one line that names it, and the project's are still listed.

delegator's own record of launches and returns is `agents.jsonl` in the plugin's data directory. Its first write or read after an upgrade renames an older `decisions.jsonl` there when `agents.jsonl` does not exist yet.

Limits of the decision record:

- The record holds what the hook sees and what the main agent writes: a question asked in plain text, a decision the main agent does not notice as one and a correction it misses are not written.
- A recommendation marked other than by `(Recommended)` is written as none.
- A quote lifted out of its context passes the command's check, and so does a quote of a prompt that reached the session without the person typing it, such as a scheduled one, when the prompt log holds it like a typed line; not measured.
- Another plugin's hook that answers the box writes its answers as the person's.
- The search goes by words: a past decision worded otherwise, in words the main agent did not give, is not found.
- A project is the directory the session opened in: a worktree or a moved checkout of the same repository is another project for the order of the search.
- A session that runs an older delegator version keeps writing `decisions.jsonl` after the rename.
- With no configuration directory, or one that is not an absolute path, there is no record directory: the capture writes nothing, and the session start gives no command, each naming the cause, and a run keeps its decisions in its own `record.jsonl`, its `decide` exiting 2 and its `record search` refused.
- A box whose write fails after another question's row was written keeps that row.

### Commands

Off means no rules at the session's start, no check on its launches, no prompt written or given back, no memory refusal, list or hand-over, no decision record command named at the start, and no bug hunt text, at the start or from `/delegator:bug-hunt on`, which still writes its setting; the question box is still written to the decision record. After `/delegator:switch on`, the bug hunt text comes at the next compaction or resume without a fork, which keep the session's id; a new session or `/clear` takes a new id, so only what `/delegator:switch` and `/delegator:bug-hunt` set with `--global` carries over to it.

| Command | Effect |
| --- | --- |
| `/delegator:switch off` | delegator off for the session, or with `--global` for every session |
| `/delegator:switch on` | delegator back on |
| `/delegator:status` | the mode, the bug hunt switch and the limit in force, the session's launches, the tool calls its background subagents wait on |
| `/delegator:agent-limit <n>` | the launch budget for the session, or with `--global` for every session |
| `/delegator:bug-hunt on` | the bug hunt on for the session, or with `--global` for every session |
| `/delegator:bug-hunt off` | the bug hunt off, its default |
| `/delegator:agent-report` | the record's counts per agent type |
| `/delegator:upgrade` | the `.yapus/` files of an older layout moved into the present one |
| `/delegator:consolidate-memory` | `.yapus/memory` created and the steps that sort the auto memory into it, made after the person's ok |
| `/delegator:write-plan` | the deep work flow, from the plan to the slices |
| `/delegator:discussion` | the work agreed with the person before its research and plan, in `agreement.md` beside the plan |
| `/delegator:deep-dive` | the research before a plan: questions, claims checked against their sources, `research_<digest>.md` beside the plan |
| `/delegator:dive-report <run directory>` | the workflow agents, tokens, time, models and tools of one workflow run per stage, and its web fetches per host |
| `/afk` | an unattended run, with a report at its end |
| `/afk off` | the run ended, with its report |
| `/afk undo` | the repository back at a run's handover, or at the state the last undo replaced |

<!-- #endregion delegator -->

<!-- #region ordo -->
## ordo

ordo installs the yapus standards and git hooks on the machine and the yapus setup in a repository; `/ordo:upgrade` and `/ordo:repo` bring them up to the plugin's version. A standard is a file of numbered rules, such as `CODE-4`; every standard but PRINCIPLES.md names the file paths it applies to.

`/ordo:machine` writes the standards into `~/.claude/rules/yapus/ordo/` and the git hooks into `~/.claude/yapus/ordo/hooks/git`. It sets the global `core.hooksPath` to those hooks when it is unset, refuses when another one is set, and prints the steps that undo it.

At the start of every session, ordo reports when it is not installed on the machine or when the installed version differs from the plugin's; it updates nothing itself.

During a session, ordo refuses a Write or Edit that puts a Unicode dash other than the ASCII hyphen into a Markdown file.

`/ordo:exclude` turns ordo off in the session's project and its worktrees: it adds the repository's root to `~/.claude/yapus/ordo/excluded.json` and a `claudeMdExcludes` entry for the ordo standards to the project's `.claude/settings.local.json`. There the git hooks check no subject or branch and add no trailer, the repository's own hooks still run, the dashes check and the scopes line are off, and delegator judges no `gh pr create` or `gh issue create` form. `/ordo:include` takes both out.

### Standards

| File | Subject |
| --- | --- |
| [ACTIONS.md](standards/ACTIONS.md) | GitHub Actions workflows |
| [BASH.md](standards/BASH.md) | bash scripts |
| [CODE.md](standards/CODE.md) | command-line programs |
| [DATA.md](standards/DATA.md) | JSON, YAML and TOML files |
| [ENGINEERING.md](standards/ENGINEERING.md) | modules, types and boundaries |
| [GIT.md](standards/GIT.md) | commit scopes |
| [GO.md](standards/GO.md) | Go code |
| [IDENTIFIERS.md](standards/IDENTIFIERS.md) | machine identifiers and text for humans |
| [INSTRUCTIONS.md](standards/INSTRUCTIONS.md) | instruction files for agents |
| [MARKDOWN.md](standards/MARKDOWN.md) | Markdown prose |
| [NAMES.md](standards/NAMES.md) | file and folder names |
| [PRINCIPLES.md](standards/PRINCIPLES.md) | principles for every change |
| [PYTHON.md](standards/PYTHON.md) | Python code |
| [REPOSITORY.md](standards/REPOSITORY.md) | technology choice and repository layout |
| [TERMS.md](standards/TERMS.md) | words for the human and the AI |
| [TESTS.md](standards/TESTS.md) | tests |
| [TYPESCRIPT.md](standards/TYPESCRIPT.md) | TypeScript code |

### Git Hooks

The commit hook refuses a subject that is not `type(scope): verb ...` with each word listed in a catalog, or that is longer than 72 characters. The type and verb catalogs ship with the hooks (`hooks/shared/catalogs/`); the scopes come from the repository's `.claude/yapus/ordo/scopes.json`, and a repository without one accepts any scope of the form. A `!` before the colon marks a breaking change.

Two subjects from this repository's history that pass:

```text
docs(readme): add the prompt log and its recall
refactor(ordo)!: rename the landmark plugin to ordo
```

The subject `update the readme` is refused with:

```text
yapus subject: "update the readme" is not in the form "type(scope): verb ...", such as "feat(hooks): add a check"; rewrite the subject
```

The repository's own `commit-msg` hook, which the global hooks path hides, runs after the yapus check, and its refusal stops the commit too.

When an agent runs git (`CLAUDECODE=1`), a commit subject that passes gets the trailers `Assisted-by: Claude Code` and `Co-authored-by: yapus <noreply@yapus.dev>`, and git refuses a new branch not named `<type>/<slug>`: the type from `hooks/shared/catalogs/types.json`, the slug of lowercase letters, digits and hyphens, at most 50 characters.

### Repository Setup

`/ordo:repo` writes the yapus repository setup into the repository at the root of the session. Every install writes the workflow `.github/workflows/yapus.yml`, the scope catalog `.claude/yapus/ordo/scopes.json`, the name check `.claude/yapus/ordo/check-names.sh` and the chosen language in `.claude/yapus/ordo/language`.

| Argument | Writes | Next steps it prints |
| --- | --- | --- |
| `typescript`, the default | the ESLint and TypeScript base under `.claude/yapus/ordo/`, the root `eslint.config.ts` and `tsconfig.json` that build on it, the `check` script with the name check, the `test` script, the pinned devDependencies and `"type": "module"` in `package.json` | `npm install`, `npm test` |
| `go`, with `go.mod` at the root | the golangci-lint config `.golangci.yml` and the name check step in the workflow | the pinned golangci-lint install, the Go checks |

For TypeScript it removes the old ESLint config files and packages. It never runs `npm` or golangci-lint.

In a repository that carries its stamp (`.claude/yapus/ordo/version`), plain `/ordo:repo` upgrades only yapus's own files to the plugin's version, in the recorded language, and refuses an argument that names another language. The root files, `scripts.test` and the scope catalog belong to the project.

The command writes nothing while a path it would write or remove has an uncommitted change, and it prints the git steps that undo it.

### Commands

| Command | Effect |
| --- | --- |
| `/ordo:machine` | standards and git hooks into `~/.claude`, once per machine |
| `/ordo:upgrade` | installed standards and git hooks up to the plugin's version |
| `/ordo:repo` | TypeScript setup of a new repository, upgrade of a set-up one in its recorded language |
| `/ordo:repo go` | Go setup of a new repository |
| `/ordo:exclude` | ordo off in the session's project and its worktrees |
| `/ordo:include` | ordo back on there |

<!-- #endregion ordo -->

## Requirements

Requires Node 24 or newer, bash 3.2 or newer, git 2.42 or newer and Claude Code 2.1.295 or newer.

## Security

Report a vulnerability as [SECURITY.md](SECURITY.md) describes.

## License

[MIT](LICENSE)
