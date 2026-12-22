---
title: orchestra
description: How orchestra rates a task by depth, plans deep work, hands it to a fixed roster of subagents and limits their launches
---

## orchestra

The session is the shared workspace of the person and the main agent. orchestra puts the orchestration rules [ORCH-1 to ORCH-8](https://github.com/bug3/yapus/blob/main/hooks/claude/orchestra/policy/policy.md) at the start of every session, and again after a resume, a clear or a compaction. Where no rule, skill or plan says who does a piece, they have the main agent divide the work by the line that names its model: on Opus 5.6, and on any model without a line, it does the work itself and launches a subagent for a large piece that runs independently of its own or for long output of which it needs only the conclusion, and on Fable 5.2 it chooses its own way of working. They have it start independent pieces together and go on with its own work while they run, and put every question for the person in Claude Code's question box, the question saying what it is about and each option what changes for the person, except in a turn that explains something the person asked about. No hook checks that a question went to the box. Hooks, the programs Claude Code runs at fixed points of a session, hold what a program can check: the launch check judges each subagent launch before it starts, and the return check caps what each subagent sends back. orchestra also checks the form of `gh pr create` and `gh issue create` calls, except in a project ordo excludes. It keeps its settings and its record in the [shared state directory](#shared-state).

### Depths

A depth is the size class the main agent names for a task before its first tool call. Every subagent description starts with it in brackets, such as `[deep] S3 ...`, and the launch check refuses a description without one. An oracle is the command whose exit code says whether a change passes, such as `npm test`.

| Depth | When | How the work runs |
| --- | --- | --- |
| `quick` | one file, a decided change of up to 150 lines, a one-command oracle | by the main agent, no plan, no subagent |
| `standard` | the default, at any size | by the main agent, which launches subagents by the line for its model |
| `deep` | several unknowns, multi-source research or work that outlives one context | a written plan, its parts built side by side where their files are disjoint |

The main agent may raise the depth on the way; lowering it is left to the person.

### Subagents

Each subagent is launched as `orchestra:<name>`, or as a `fork`, which starts with the session's conversation. The launch check refuses the built-in agent types that stand in for the roster (`general-purpose`, `Explore`, `Plan`, `claude`), and a subagent launches no other subagent, except a finisher that launches the diff reviewer for its own diff; the `/code-review` a bug-hunter calls runs as a subagent of the bug-hunter.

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
| `codex` | one brief carried to Codex and its answer back, in the [hybrid mode](#hybrid-mode) alone |

Each subagent launched as `orchestra:<name>` receives a return contract at its start: a return written as text opens with DONE, PARTIAL, QUESTIONS or BLOCKED and stays within 12,000 characters, about 3,000 tokens, so one return cannot flood the session. A longer return is sent back once to be shortened and passes on the second try. A workflow agent answers a script through a structured answer, which the limit does not bind and the gate does not judge.

### Deep Work

Deep work is a task rated `deep`: it is planned in writing before the first edit and carried out in slices, or in sub-plans when it gets a master plan. A slice is the part of the plan one finisher takes in one launch: its own files, acceptance criteria and oracle, and one or more commits of one intent each, or none when it changes nothing or only files in the plan's directory. The skill `/orchestra:write-plan` runs the flow.

A deep work that holds two or more parts that can each be finished, reviewed and merged into the default branch alone, the merge leaving what its user runs working, gets a master plan and one sub-plan per part only when the split gains more than it adds; any other keeps one plan. The gain is one the facts show: a part its user can use before the rest lands, parts that take different depths, parts that can be built at the same time, or a change reviewed in parts where one plan would have it reviewed whole. What the split adds is, for each sub-plan, its own review, its own pull request and what the project raises or registers per release, and the master plan's own review. The plan-writer names both in the plan's Decisions, and when the work holds parts that could be sub-plans but the gain falls short, it writes one plan and names there the split it weighed and why not. A part whose merge alone would leave the product half built, such as a run without its guard, is a slice of a sub-plan. Each sub-plan carries the texts people read about its own change; a part that holds only such texts, or only what the project raises or registers for a release, is no sub-plan, and a part that changes no file that merges, such as a measurement or a trial run, belongs to the sub-plan whose decision it serves or to the master plan's Acceptance.

The master plan is `plan.md` in the work's topic directory, with the sections Goal, Facts, Decisions, Acceptance, Sub-plans, Risks and Status: what all its sub-plans share, and in place of slices a table with one row per sub-plan, `SP1` to `SPn`, with its name, what it delivers, what it waits for and what breaks if it starts earlier: the file both change or what it uses that the other builds, never an order, the person's preference or caution, its depth, directory, branch, goal, files, finish line and check command. A sub-plan waits for another when they change the same file or it uses what the other builds, and only then. A quick or standard sub-plan is its row alone, with no plan of its own and its reviews in `sub-plans/<part>/reviews/`; a deep one has its own plan in the directory its row names, `sub-plans/<part>/` inside the master plan's directory, its Goal opening with the master plan's path. A sub-plan's depth is not the task's: the task stays deep, every launch for a sub-plan starts with `[deep]` and the sub-plan's id, such as `[deep] SP2 ...` or `[deep] SP2 S3 ...` for a slice of it, and the sub-plan's depth names its process alone; a quick sub-plan still has its diff reviewed.

The plan review always judges a master plan: its cut by the rules above, a quick or standard row as a slice, with a check that can fail, and a deep row by its cut alone. With the open decisions, the main agent asks the person, in one question that shows the Sub-plans rows, whether the cut and the depths stand, and shows the changed rows again when the answer changes them; the answer that they stand approves the master plan once, and no sub-plan's plan is written or built before it. The plans of the deep sub-plans that wait for none are written right after it at the same time, and a waiting one's when the ones it waits for are done, each with no approval of its own, its open decisions taken from the agreement and the master plan and recorded, and only those that are the person's asked.

Each sub-plan starts once the ones it waits for are done and its files are disjoint from those of the running ones, and is built at its depth: a deep one by the steps below, its commits landing and its checks running in a worktree of its own on its branch; a quick one by the main agent and a standard one by one `orchestra:builder`, in a worktree on its branch, each of these two then with one `orchestra:diff-reviewer` on its whole diff whatever its size. The main checkout switches to no sub-plan's branch, and the main agent updates the master plan's Status each time a sub-plan is done. Each sub-plan gets a branch of its own, named as the work's branch with `-<part>` added, for a pull request of its own to the default branch, and no branch stands between the sub-plans and the default branch, which a waiting one's local base is not: one that waits for none starts from the default branch, and a waiting one after the ones it waits for have merged, or from a local branch that holds their commits while they have not, its pull request opened once theirs have merged and the default branch is merged into its branch; pushing and opening a pull request follow the instructions in force.

1. Plan: `orchestra:plan-writer` writes `.yapus/plans/<YYYY-MM>/<topic>/plan.md`, under the month the plan starts in, or a deep sub-plan's under the master plan's month even when that month has passed, with the topic's `agreement.md` as its first source when the directory holds one, and with a table of long steps when the work holds a step that runs for many minutes outside a finisher, such as a build, a measurement or a trial run, naming beside each long step every work independent of it and of each other; on its first return the main agent launches in one message, before the first edit, the plan review when the plan touches more than one module or a public interface or is a master plan, and the measurement of each fact the plan marks unmeasured and each probe or reading it names, the short ones together in one subagent.
2. Plan review: when the plan touches more than one module or a public interface or is a master plan, `orchestra:plan-reviewer` judges it once before the first edit, a second round only for a blocker the first round's fold left open, holding only the slices or sub-plans it stops, after the person's questions, counting as a defect a long step whose row leaves out a work independent of it; meanwhile the main agent reads the plan against what the person said in the session and adds each point it misses or contradicts to the defects.
3. The person's decisions: after the review, the main agent asks the person the open decisions that are theirs and that the agreement leaves open in one batch, the most consequential first, each as a question of its own with its context inside, takes the others as recommended, records both in the plan, and sends the plan-writer the defects, the measurements and the answers in one message; each name the person will type or see that the work adds and the agreement does not decide is asked as a question of its own with alternatives, before the first finisher.
4. Slices: one `orchestra:finisher` per slice, in a worktree of its own, edits only the slice's files and runs its oracle, with the commit the slice started from as its base when it takes one, until it passes or one failure survives two repairs; every slice whose needed slices have landed and whose files are disjoint from those of the running slices starts at once, and a decision a slice leaves for the person is asked when it returns. Each long step starts in the background once what it comes after is done, with every work its row names beside it launched in the same message; the main agent ends its turn only when nothing independent is left and never waits for a long step in a foreground script.
5. Diff review: unless the slice changed nothing or only files in the plan's directory, the finisher writes the slice's diff to a file and launches `orchestra:diff-reviewer`, the one nested launch the launch check admits, then repairs what a REWORK names and has the repair's diff alone reviewed, with the defects the REWORK named and the slice's acceptance criteria. It looks itself at each point the review marks unsure and repairs the ones that hold. When a review gives no verdict, or the third or a later one still asks for rework or leaves an unsure point that holds, it commits nothing more and returns the reason.
6. Commit: the finisher commits the slice alone, or makes no commit when it changed nothing or only files in the plan's directory, never pushes, and returns the commits, the oracle's exit code, the verdict when a review ran and the path of the detail file `slices/<slice>/notes.md` in the plan's directory, beside the slice's `diff.patch` and `repairs/<n>.patch` when a review ran, which holds the rest.
7. Landing: the main agent cherry-picks the slices' commits onto one branch in the plan's order when a later slice needs them and at the end, the version commit after the whole review of step 8 when it applies, and runs the oracle on the landed tip; a slice whose finisher returns DONE with no change, or with changes in the plan's directory alone, has landed when it returns.
8. Whole review: when every slice of the plan has returned and a review of the whole change applies, the main agent lands every commit but the version commit and starts in one message each review that applies: `orchestra:diff-reviewer` on the whole diff in a plan of five or more slices, or of slices that share state or a code path; the bug hunt when it is on and its count names it; each other review the person or the project names. It lands the version commit after the repairs of their findings and runs the plan's measurements of the whole on the repaired tip.

The bug hunt is off by default; `/orchestra:bug-hunt on` turns it on. While it is on, the main agent counts with a program the changed non-test code lines from the base to the landing branch's tip, the base being the merge base nearest the tip among the default branches and the remotes' `HEAD` refs that do not already hold it, and when the count passes the program's limit it launches `orchestra:bug-hunter` subagents, pinned to Opus whatever the session's model. For a sub-plan built on the local branch of a sub-plan it waits for while that one is unmerged, the main agent gives the count the branch it was built on after the tip, and the range runs from their merge base, so that the count, the bug hunt and the review of the whole change read the sub-plan's change alone. Once that one has merged, the default branch is merged into its branch first, and the count and the review of the whole change run with no base. Each bug-hunter runs in a worktree of its own, set in its agent definition, so that the review cannot move the main checkout. It runs Claude Code's `/code-review high` on the counted range and writes the findings to `reviews/<round>/bug-hunter/<n>.json` under the plan's path below `.yapus/plans/` in the session's scratchpad directory, so that the hunts of two plans in one session stay apart, and the main agent moves the round's `bug-hunter/` folder into the plan's `reviews/<round>/`. The important findings that share a file become one repair slice and each other one a slice of its own, and the nits and each `pre_existing` finding stay open in the plan's Status. When the count fails or its Bash call is refused, the main agent launches no bug-hunter and tells the person the failure line or the refusal.

Outside deep work, a change of more than 150 lines goes once to `orchestra:diff-reviewer` before the main agent reports it done; the repair of a REWORK goes once to a review of its own diff alone, with the REWORK's defects and the task's acceptance criteria, and when that review asks for rework too, the main agent repairs what it names, launches no third review and tells the person which repair was not read again. When a review returns no verdict, the change is not done, and the main agent tells the person why.

### Hybrid Mode

In the hybrid mode Codex, OpenAI's coding agent, works beside the Claude agents of a Claude Code session: it thinks a question through on its own, researches, reviews and builds, so that a second model can see what the first one missed. The mode is off until `/orchestra:hybrid on`, and no other part of yapus needs Codex: with the mode off the main agent is told of it only by the line of `orchestra:codex` in its agent list. A session of the Codex CLI itself runs [yapus for Codex](/codex) instead.

The mode needs the Codex CLI on `PATH`, signed in with a ChatGPT account through `codex login`. A sign-in that bills each call, such as an API key, is refused, and `OPENAI_API_KEY` and `CODEX_API_KEY` are not passed to Codex. `/orchestra:hybrid on` says whether Codex is ready and how much of its weekly limit is used, or what is missing, and that what Codex is given and opens goes to OpenAI. While Codex is missing, signed out or at its limit, a launch returns BLOCKED with the reason and the work goes on with the Claude agents; type `/orchestra:hybrid on` again once Codex is back. A session already at work in the mode launches it again by itself after the reset of a used-up window. With orchestra off the mode waits. If hybrid mode is on when you run `/orchestra:switch on`, its rules follow the orchestra policy.

| Moment | Codex's part | `use` |
| --- | --- | --- |
| a [discussion](/contextus#discussion) | what in the person's words can be read two ways, and where an unattended run would stop | `discussion-reader` |
| before a plan, a choice later steps build on or the search for a root cause | a design or a diagnosis of its own, without the main agent's view | `blind-design` |
| the plan review | a solution that passes every acceptance criterion and still defeats what the person asked for | `wrong-solution` |
| the start of a slice that builds a behavior | scenarios from the requirement and the interface, the implementation unread | `blind-tests` |
| a check that fails the second time | a second diagnosis, beside the main agent's repair | `second-diagnosis` |
| a long command, or a slice whose files no other open slice shares | a part of the work, built in a worktree of its own | `hands` |
| the [bug hunt](#deep-work), when it is on | one of the two hunts, the other by `bug-hunter` | `bug-hunt` |
| a [deep dive](/contextus#deep-dive) | more sources, and evidence against a claim | `deep-dive` |
| the direction facts of an [`/afk` run](/autonomia#unattended-runs) | whether the work heads for the goals, what is stuck and what can start now | `companion` |
| the end of a deep work | what in the session's record cost most, and the smallest change that would prevent it | `look-back` |

The main agent launches `orchestra:codex` as `[deep] codex: <what for>`. When Codex builds a slice, the description starts with its id after the depth, as in `[deep] S3 codex: <what for>`, so `/afk` sees the slice as started. It is a Claude agent on Haiku that carries the brief to Codex and the answer back; outside a deep dive it counts toward the [launch budget](#launch-limits). The model is GPT-6.3 Astra unless the brief names another. The rules of the mode tell the main agent to give Codex the person's own words and none of its own view, to go on without waiting for the answer, to check the answer before it acts on it, and to record what it was worth. `/orchestra:hybrid` shows these outcomes per use, and `/orchestra:agent-report` shows calls per use, how many answered, failed or stopped, and median seconds and tokens. The brief, the whole answer and Codex's events of each call stay in the project, in `.yapus/hybrid/<session id>/<agent id>/`, which git ignores.

OpenAI receives the brief, the person's words in it and the files Codex opens, including the session transcript for `look-back`. Each job ignores the user's Codex configuration, including its MCP servers and shell network permissions, and cannot launch subagents. Its sandbox does not keep it from opening files outside the project. With `access: write` for `hands`, Codex can write in temporary folders and in a linked worktree of the project. The main checkout, the checkout where the session opened, the one it currently works in and a worktree that holds one of them are all refused. The main agent tests and commits the change because Codex cannot commit. When it searches the web it holds no shell.

Limits:

- A full 5-hour or weekly window blocks a call. If both are full, Codex reports the later reset.
- Each courier carries one brief. A follow-up after it finishes returns BLOCKED. Launch a new `orchestra:codex` and give it the previous answer's path.
- A call ends after 10 minutes with web search, 30 when it reads and 60 when it writes, or 5 minutes after the subagent that carries it last asked for the answer, whichever comes first.
- The return check sends the carrying subagent back while its call has not ended and, outside a deep dive, when its return differs from the one the program stored for the call; after three times the next return passes. A return with no `answer:` line is no answer of Codex.
- Calls that run at once share the one sign-in of your Codex CLI. OpenAI advises one job at a time for a sign-in, and users have reported Codex signed out after two processes renewed it together; run `codex login` when a call says that Codex is not signed in.
- A deep dive's calls get no recorded outcome; its research file shows what they brought.

### Launch Limits

The launch budget is the number of subagent launches admitted in one session. orchestra counts the launches of a session and refuses the one past the budget.

The budget is 60 by default, above the 53 launches of the busiest measured session. `/orchestra:agent-limit <n>` sets another whole number for the session, or with `--global` for every session.

In an active `/afk` run of autonomia the refusal names no person, and the judge launches [autonomia](/autonomia#unattended-runs) names still pass past the budget.

The launch check also refuses a `quick` launch and a finisher outside `deep`. After a refusal the main agent tells the person what was refused and why, and does not split the work into smaller launches.

orchestra records every launch and return verdict in `agents.jsonl` in the [shared state directory](#shared-state), which never leaves the machine; `/orchestra:agent-report` prints the record's counts per agent type.

### Commands

Off means no rules at the session's start, no check on its launches, no bug hunt text, at the start or from `/orchestra:bug-hunt on`, which still writes its setting, and in memento no prompt written or given back, no memory refusal, list or hand-over and no decision record command named at the start; the question box is still written to the [decision record](/memento#decision-record). After `/orchestra:switch on`, the bug hunt text comes at the next compaction or resume without a fork, which keep the session's id; a new session or `/clear` takes a new id, so only what a command set with `--global` carries over to it.

| Command | Effect |
| --- | --- |
| `/orchestra:switch off` | orchestra off for the session, or with `--global` for every session |
| `/orchestra:switch on` | orchestra back on |
| `/orchestra:status` | the mode, the bug hunt switch, the hybrid mode unless it is off and the limit in force, the session's launches, the tool calls its background subagents wait on |
| `/orchestra:agent-limit <n>` | the launch budget for the session, or with `--global` for every session |
| `/orchestra:bug-hunt on` | the bug hunt on for the session, or with `--global` for every session |
| `/orchestra:bug-hunt off` | the bug hunt off, its default |
| `/orchestra:hybrid on` | the [hybrid mode](#hybrid-mode) on for the session, or with `--global` for every session, and whether Codex is ready |
| `/orchestra:hybrid off` | the hybrid mode off, its default |
| `/orchestra:hybrid` | the hybrid mode in force, Codex's state and what its answers were worth per use |
| `/orchestra:agent-report` | the record's counts per agent type and Codex calls per use |
| `/orchestra:write-plan` | the deep work flow, from the plan to the slices |

### Shared State

orchestra, memento, contextus and autonomia keep the settings and records they share in `~/.yapus/user-data/state/claude/<profile>/<origin>/`: `<profile>` is `default` for `~/.claude` and the sha256 of the real path of `CLAUDE_CONFIG_DIR` when that names another directory, and `<origin>` is `yapus` for an install from the yapus marketplace and `inline` for a load by `--plugin-dir`. It holds the mode, the launch budget, the bug hunt switch and the hybrid switch, each for one session in `sessions/<session>/<plugin>/` or for every session in `global/<plugin>/`, the files of each session, the logs of launches and hand-overs, the agent record `agents.jsonl` and the list of `/afk` runs. Each plugin keeps its own error logs, and autonomia the marker of an active run and the `/afk` prompt its hook hands to its command, in the data directory Claude Code gives the plugin. The marker names the state directory the run started with, so autonomia's hooks find the run even when a later process names another configuration directory. When the state directory comes from a configuration directory or a data directory that is not an absolute path, the return check and the gh check write the cause to stderr and judge as they do with no state directory, writing nothing there; every other program that needs the state directory names the cause and writes nothing. Nothing of an install from before the [division into these plugins](/from-delegator) carries over.

Outside `~/.yapus` and the data directory a harness gives a plugin, yapus writes a file into `~/.claude` or `~/.codex` only when the harness loads it from that fixed place and no plugin or hook can supply it, such as the standards of ordo. It leaves the files a person also edits, such as `CLAUDE.md` and `settings.json`, as they are, but for the sandbox grant in Codex's `config.toml` that a person asks for with `--writable-roots`.
