# <img src="docs/public/logo.svg" alt="" height="33" align="absmiddle"> yapus

[![test](https://github.com/bug3/yapus/actions/workflows/test.yml/badge.svg)](https://github.com/bug3/yapus/actions/workflows/test.yml) [![license](https://img.shields.io/github/license/bug3/yapus)](LICENSE) [![docs](https://img.shields.io/badge/docs-yapus.dev-640B15)](https://yapus.dev)

> If an AI writes the code, what keeps it sound?

**Standards and orchestration for coding with an AI agent.** yapus is a set of Claude Code plugins for keeping AI-written software sound and maintainable: standards for the work, an orchestrator that divides a large task among subagents, and the mechanisms that hold both.

<!-- #region codex -->
**Codex** - The five Claude Code plugins also run in the Codex CLI as a [preview you install from a checkout](https://yapus.dev/codex). See the Codex commands and limits for [ordo](https://yapus.dev/codex#ordo), [memento](https://yapus.dev/codex#memento), [orchestra](https://yapus.dev/codex#orchestra), [contextus](https://yapus.dev/codex#contextus) and [autonomia](https://yapus.dev/codex#autonomia).
<!-- #endregion codex -->

<!-- #region plugins -->
| Plugin | What it does | Commands |
| --- | --- | --- |
| **ordo** | the standards and git hooks for a machine; lint, CI and commit checks for a repository | `/ordo:machine`, `/ordo:repo`, `/ordo:upgrade`, `/ordo:exclude`, `/ordo:include` |
| **memento** | keeps what you typed and decided and what the project learned, and brings it back when it matters | `/memento:organize` |
| **orchestra** | rates a task, plans deep work, hands it to a fixed roster of subagents, limits their launches, has their work reviewed | `/orchestra:write-plan`, `/orchestra:status`, `/orchestra:switch`, `/orchestra:agent-limit`, `/orchestra:agent-report`, `/orchestra:bug-hunt`, `/orchestra:hybrid` |
| **contextus** | agrees a deep work with you point by point; checks claims against their sources | `/contextus:discussion`, `/contextus:deep-dive`, `/contextus:dive-report` |
| **autonomia** | keeps a session working toward a finish list while you are away, under a guard, with a record and an undo | `/afk`, `/afk undo` |
<!-- #endregion plugins -->

<details>
<summary>The subagent roster of orchestra</summary>

| Agent definition | Job |
| --- | --- |
| `builder` | decided edits, until a test command passes |
| `reader` | read-only search |
| `runner` | named commands and their exit codes |
| `web-researcher` | one external question, one URL per claim |
| `mcp-operator` | one task in a browser or a connected app |
| `plan-writer` | the written plan of a large task |
| `plan-reviewer` | GO or REVISE on a plan |
| `finisher` | one part of a plan: edit, test, review, commit |
| `diff-reviewer` | APPROVE or REWORK on a diff |
| `bug-hunter` | `/code-review` on a plan's whole change |
| `research-writer` | the research file of a deep dive |
| `codex` | one brief to Codex, in the hybrid mode |

</details>

<!-- #region features -->
## Features

### Work While You Are Away

- **Unattended runs** - `/afk` hands the session to the main agent, which decides its own questions and works toward a finish list of checks it writes at the start, within a time limit of 12 hours by default. A few dialogs still wait for you. [More](https://yapus.dev/autonomia#unattended-runs)
- **Decision record** - each answer you give in a question box and the typed decisions the main agent notices, kept for every project on the machine, so an unattended run can decide as you did. [More](https://yapus.dev/memento#decision-record)
- **Report** - `return.md` holds the outcome, the decisions taken in your place and the skipped steps; a crash leaves the one written at the last stop.
- **Undo** - `/afk undo` sets the repository back to the handover, your own later changes included; typed again, it brings them back.

> [!WARNING]
> An `/afk` run skips a push, a pull request or a merge only when it can see one in the command. A script that pushes, publishes, deletes or spends from the inside is not seen. [Limits](https://yapus.dev/autonomia#unattended-runs)

### Large Tasks, Planned

- **Sized to the task** - a small change runs with no plan; a large one, which yapus calls deep work, gets a written plan. [More](https://yapus.dev/orchestra#depths)
- **Discussion first** - `/contextus:discussion` settles open points of deep work with you before research and plan. [More](https://yapus.dev/contextus#discussion)
- **Plan in slices** - `/orchestra:write-plan` writes the plan before the first edit and builds it in slices, parts with their own files and test command, side by side where files are disjoint. [More](https://yapus.dev/orchestra#deep-work)

### Gathering Context

On request, `/contextus:deep-dive` gathers and checks the context of a large task before its plan is written. It is a workflow: a script that runs in the background with agents of its own, the workflow agents. [More](https://yapus.dev/contextus#deep-dive)

- **Questions** - 3 to 12, each for the repository or the web, with one web question on prior work elsewhere; up to 4 more when the answers leave gaps.
- **Sources** - the repository's files, and for the web first a built-in catalog of keyless public sources, such as arXiv, OpenAlex, the GitHub API and Hacker News search, then a web search for what they leave open.
- **Checked claims** - a workflow agent that did not gather a claim checks it against the lines or the page it cites.
- **What you get** - `research/<digest>.md` in the plan's directory, a source the plan-writer is given: verified claims, the ones voted against under `Not supported`, the undecided under `Unverified`. Verified means the source says it, not that it is true.
- **Bounded reach** - a workflow agent that opens web pages holds only search and fetch tools, and its prompt holds its one question, not the task.

### Context and Memory

- **Context management** - a subagent can take a large independent piece, or long output of which the main agent needs only the conclusion; where no plan or rule says who does a piece, that depends on the main agent's model. [More](https://yapus.dev/orchestra)
- **Parallel work** - independent pieces start together, each subagent on its own files, while the main agent goes on with its own work.
- **Return cap** - a subagent's return past 12,000 characters is sent back once to be shortened.
- **Survives compaction** - after a compaction, the newest prompts you typed come back with the paths of the newest plans, within 5,400 characters. [More](https://yapus.dev/memento#prompt-log)
- **Sorted memory** - Claude Code keeps notes across sessions, its auto memory, and loads their index, `MEMORY.md`, in every session. With `.yapus/memory` in a project, memento keeps auto memory for what every session needs and sorts every other fact into that directory: `work` for open items, `rules` for how to act in a named situation, `reference` for the rest. When you correct the agent or pass over its recommendation, it keeps the lesson in one place, a check, the repository's text, the project's memory or your rules for every project. [More](https://yapus.dev/memento#memory)
- **Project memory** - `/memento:organize` creates `.yapus/memory` and sorts auto memory into it, after your ok.

### Independent Review

- **Plan review** - before any edit, a subagent that never saw the conversation judges a plan such as one that touches more than one module or a public interface.
- **Diff review** - a subagent returns APPROVE or REWORK on a finished diff: each slice that changes a file outside the plan's directory. Outside a plan, a session that changed more than 150 lines is sent back once, before it ends, to hunt for the defects of its own change.
- **Bug hunt** - `/orchestra:bug-hunt on` adds Claude Code's `/code-review` on a plan's whole change once a count of its changed lines passes a limit; off by default.
- **Hybrid mode** - if you have the Codex CLI and a ChatGPT sign-in, `/orchestra:hybrid on` sets Codex beside the Claude agents, for example for a design of its own, a second diagnosis or a part of the build; the briefs and what Codex opens go to OpenAI; off by default. [More](https://yapus.dev/orchestra#hybrid-mode)

### Cost Control

- **Model per subagent** - each agent definition names its model: Haiku for running commands; Sonnet for reading, web research and browser tasks; Opus for edits, plans, reviews and the research file. A deep dive sets the model of some of its stages itself.
- **Launch budget** - a budget of 60 subagent launches per session by default; `/orchestra:agent-limit <n>` sets another. [More](https://yapus.dev/orchestra#launch-limits)
- **Launch check** - each subagent launch is judged before it starts, and one past the budget is refused.

### Standards and Git

The rules are there to keep AI-written software sound and maintainable, and yapus adds one only when it protects a change more than it slows it down.

- **Standards** - files of numbered rules, each with an id such as `CODE-4`, on subjects that include code, tests, names, Markdown, git and instructions for agents; each but `PRINCIPLES.md`, the rules for every change, loads only for the paths it names. [More](https://yapus.dev/ordo#standards)
- **Held by checks** - a rule a program can check is held by a hook or a test, and a pass-or-fail command, not a sentence, decides that a change is done.
- **Principles** - for every change, such as keeping every fact in one place (P-1) and giving one change one intent (P-9). [More](https://yapus.dev/standards/PRINCIPLES)
- **Git hooks** - git refuses a commit whose subject is not `type(scope): verb ...`, in every repository on the machine. [More](https://yapus.dev/ordo#git-hooks)
- **Repository setup** - `/ordo:repo` writes the CI workflow, the list of commit scopes, a check of file names and the TypeScript or Go lint setup. [More](https://yapus.dev/ordo#repository-setup)

<!-- #endregion features -->

## How a Large Task Moves

```mermaid
flowchart TD
    T["Large task"] --> P["Written plan"]
    T -. "when you or the<br/>main agent start it" .-> D["Discussion<br/>open points agreed"]
    T -. "when you ask" .-> R["Deep dive<br/>claims checked"]
    D -.-> P
    R -.-> P
    P -. "for example when it<br/>spans several modules" .-> PR["Plan review<br/>GO or REVISE"]
    PR -.-> Y
    P --> Y["Your decisions"]
    Y --> S["Slices"]
    S --> DR["Diff review<br/>unless only files in the<br/>plan's directory changed"]
    DR --> L["Commits landed"]
    A(["/afk"]) -. "while you<br/>are away" .-> S
```

## Quick Start

In a Claude Code session:

<!-- #region install -->
```text
/plugin install yapus --marketplace bug3/yapus
```
<!-- #endregion install -->

Or tell your agent: "Follow https://yapus.dev/llms.txt to install yapus."

The full steps: [yapus.dev/quick-start](https://yapus.dev/quick-start). For the Codex CLI: [yapus.dev/codex](https://yapus.dev/codex#install).

## Requirements

<!-- #region requirements -->
Requires Node 24 or newer, bash 3.2 or newer, git 2.42 or newer and Claude Code 2.1.295 or newer.
<!-- #endregion requirements -->

## Security

Report a vulnerability as [SECURITY.md](SECURITY.md) describes.

## License

[MIT](LICENSE)
