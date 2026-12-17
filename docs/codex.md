---
title: Codex
description: Install the five yapus plugins for the Codex CLI from a checkout, see what each one does there and where the preview stops
---

## Codex

The five plugins also run in the Codex CLI, as a preview that you build and install from a checkout of this repository. The standards, the reviews of a change, the project memory and the research of a repository work there. Web research and unattended runs do not. Each plugin is described for Claude Code on its own page: [ordo](/ordo), [memento](/memento), [orchestra](/orchestra), [contextus](/contextus), [autonomia](/autonomia).

The preview needs Node 24 or newer, bash 3.2 or newer, git 2.42 or newer and Codex CLI `0.178.0`; the installer also accepts `0.178.0-alpha.5`. The windows of the Codex desktop app, such as its plugin and hook settings, were not tried. Claude Code is not needed.

### What Works

| Plugin | On Codex | Not on Codex |
| --- | --- | --- |
| **ordo** | the standards at the start and for the files a patch names, the git hooks of the machine, the repository setup | catching every write a shell command makes |
| **memento** | the record of what you typed and decided, the project memory, the handoff of a task between Codex and Claude Code | a handoff found from any wording |
| **orchestra** | the size class of a task, managed workers that read, review and propose a change, the plan of deep work, the review before a turn ends | the web researcher; Codex's own subagent tools while orchestra is on |
| **contextus** | the discussion before a plan, the research of a repository with each claim checked | research on the web |
| **autonomia** | the refusal of a start, with its reason | an unattended run |

### Install

Run these in the root of a checkout you have read. The build needs the checkout's development dependencies; the installed hooks need Node alone.

```sh
npm ci
market="$HOME/.yapus/market"
mkdir -p "$HOME/.yapus"
npm run codex -- build "$market"
npm run codex -- install "$market" yapus
npm run codex -- doctor "$market" yapus
```

`yapus` installs all five. A plugin's name in its place installs that plugin with the ones it needs:

| Name | Installs |
| --- | --- |
| `ordo` | ordo |
| `memento` | memento |
| `orchestra` | orchestra |
| `contextus` | orchestra, memento, contextus |
| `autonomia` | orchestra, memento, contextus, autonomia |
| `yapus` | all five |

Keep the market directory: `upgrade` rebuilds it from the checkout. An install leaves a plugin as it is when it is enabled at the same version with the same files.

Codex then asks you to trust the hook commands of each plugin; `/hooks` in the CLI lists them. Read them, approve the ones of the yapus plugins, start a new session and send one message. `doctor`, run from that session, says whether the hooks ran for it; run from another terminal, it can say only what is installed.

In a session, call a skill by its full name, such as `$ordo:machine`:

| Plugin | Skills |
| --- | --- |
| ordo | `ordo:machine`, `ordo:upgrade`, `ordo:repo`, `ordo:exclude`, `ordo:include` |
| memento | `memento:organize`, `memento:upgrade`, `memento:record`, `memento:handoff` |
| orchestra | `orchestra:write-plan`, `orchestra:status`, `orchestra:switch`, `orchestra:agent-limit`, `orchestra:agent-report`, `orchestra:bug-hunt` |
| contextus | `contextus:discussion`, `contextus:deep-dive`, `contextus:dive-report` |
| autonomia | `autonomia:afk` |

### Writes Outside the Project

yapus keeps its records under `~/.yapus`: what you decided, the tasks handed over, the settings and the checks of a session. The hooks write there. A command that Codex runs through its shell tool is held by the session's sandbox: with `workspace-write`, which lets a command write in the project, the temporary directory and `/tmp`, the write to `~/.yapus` is refused. Most skills that set or record something are such commands: `$orchestra:agent-limit`, `$orchestra:switch`, `$orchestra:status run --` and `finish`, `$memento:record`, `$memento:handoff` and `$contextus:discussion` among them.

On macOS the command then names the path that was refused and asks you to approve that one command outside the sandbox and run it again. To let every command of a session write the store instead, name it a writable root in your Codex `config.toml`:

```toml
[sandbox_workspace_write]
writable_roots = ["/Users/example/.yapus"]
```

### ordo

ordo gives the general standards at the start of a session and picks the others by the files a patch names. When a patch arrives before the standards for its files, ordo declines it once with them and asks for the patch again; standards that do not fit the denial come with the retry, and any still left out are named. A patch that adds an em or en dash to a Markdown file is declined every time. A write that a shell command makes is not always seen: name the files, and read the diff.

`$ordo:machine` installs the git hooks for the machine. It sets the global `core.hooksPath` only when none is set, to `~/.yapus/ordo/hooks/git`. A machine that Claude Code set up first keeps its hooks, at the same ordo version, and a hooks path of another tool stops the install. A commit by Codex gets the trailer `Assisted-by: Codex` only while a session with ordo is open in the same repository: from a session opened elsewhere the commit gets no trailer and the branch name is not checked.

`$ordo:repo` sets a repository up as it does in Claude Code, for both clients: the lint and type configuration and a CI workflow at the root, its own files under `.claude/yapus/ordo/`. TypeScript is the default, Go comes with the argument `go`. It refuses to replace a file with uncommitted changes, and a first setup removes an older ESLint or golangci-lint configuration. Run again in a repository it has set up, it upgrades the setup: it keeps the project's scopes and the TypeScript wrappers `eslint.config.ts` and `tsconfig.json`, and writes the other files again, a root `.golangci.yml` among them. `$ordo:upgrade` upgrades the hooks of the machine, not a repository.

### memento

memento records what you type under `.yapus/sessions/` of the main checkout, also from a linked worktree, and lists up to 12 entries of the project memory at the start. A decision counts when a line you typed carries it; the answer of a tool or of a question box alone does not.

`$memento:handoff` moves a task between sessions of the two clients on one machine. In the session that gives the task up:

1. `checkpoint` saves where the task stands: the prompt it began with, the step done, the next step and the decisions it rests on. It is refused while a managed worker runs.
2. `release` gives the task up.

In the session that takes it, `search` and `show` find the task and `claim` takes it. A claim needs the branch and the worktree the checkpoint was made in, and a task that was released; otherwise the session may read the task and not write. Two tasks that read the same in the list cannot be told apart by name, and the claim is refused with their ids.

memento starts these by itself only on fixed words. On Codex, a session looks for a task when a prompt holds one of `resume`, `continue`, `pick up`, `devam`, `devral`, `sürdür` or `kaldığımız` and names `claude`, `codex` or a session id. In Claude Code, memento acts only on a prompt that names `codex`: with one of those words it looks for the task, and with one of `devret`, `aktar`, `handoff` or `hand off` it offers `checkpoint` and `release`. For any other wording, call the skill.

### orchestra

orchestra rates a task `quick`, `standard` or `deep`, as in Claude Code. A change is `quick` when its approach is decided, it touches one file with one check, carries no risk and changes at most 150 lines; the session makes it itself. Beyond that the work goes to managed workers, each a separate Codex conversation that orchestra starts and follows through its tools `start`, `status`, `result`, `cancel` and `reconnect`. While orchestra is on, Codex's own `spawn_agent`, `spawn_agents_on_csv` and `resume_agent` are denied.

| Worker | Returns |
| --- | --- |
| `reader`, `plan-reviewer`, `diff-reviewer`, `bug-hunter` | an answer from the sources or the diff it was given, read-only |
| `builder`, `finisher` | a patch as a proposal |
| `plan-writer` | a plan as a draft |
| `runner`, `mcp-operator` | no worker |
| `web-researcher` | no worker, switched off |

The session applies a proposal itself with `apply_patch`, and does the work of a `runner` or an `mcp-operator` itself: a check runs as `$orchestra:status run -- <command>`, within 10 minutes. A session may start 60 workers, at most four at a time, and two that would change the same file do not run together; the conversations of a deep dive are counted in neither limit. `$orchestra:agent-limit 10`, `$orchestra:switch off` and `$orchestra:bug-hunt on --global` set what their names say, each typed as a message of its own.

**The review before a turn ends.** When a session that began on a clean tree has changed more than 150 lines, files not yet tracked among them, orchestra holds the end of the turn once and asks for a `diff-reviewer` APPROVE of the tree as it stands; a change that lies wholly under `.yapus/plans/` is exempt. A session that began on a tree with changes is left out, and says so once. With the bug hunt on, a change of more than 333 lines also needs two `bug-hunter` reviews; tests, Markdown, JSON and lock files are not counted. Whether these find what Claude Code's `/code-review` finds was not measured.

A review reads the diff with 32 lines around each change, and with three when that passes 128 KiB. No review runs on an empty diff, a binary file, a path that is not UTF-8, a file not yet tracked, an unmerged path, a path Git was told to skip or to assume unchanged, a submodule that is dirty, linked, without a commit or staged in part, a diff still past 128 KiB, or a change that holds a private path: `.env`, `.env.<name>`, `*.pem`, `*.key` and yapus's own state. The refusal names what stopped it, and a change with no review stays unapproved.

**With the switch off**, orchestra starts no worker and holds no turn, and memento stops recording prompts, listing the memory and looking for a handoff. The check of `gh` commands, the one Claude Code has, runs either way. A worker that still runs can be asked for its status and its result, cancelled and reconnected.

### contextus

`$contextus:discussion` settles a deep work with you before its plan, by the point kinds and the agreement form of Claude Code, with at most five questions at a time. It shows a line for your ok; type that line as shown. A change to the agreement after your ok needs a new one.

`$contextus:deep-dive` researches the repository for a plan: 3 to 12 questions that name their files, each answered in a conversation of its own with up to eight claims, each claim then checked against its source in another, and one more round of up to four questions. The result is `research_<digest>.md` beside the plan. A source that matches a claim shows that the claim is in the source, not that the source is right. When a stage ends with no answer, the dive stops and the same dive cannot be started again, since a worker may have run; `$contextus:dive-report` shows which.

### autonomia

No unattended run starts on Codex: the client gives yapus no way to confirm who writes during a run, which processes a command leaves behind and what the run is billed to. `$autonomia:afk` refuses a start and says so. With no run, there is nothing to stop or to undo.

### Role Models

A worker runs on the session's model at no higher effort: `high` at most, `medium` for the diff reviewer. To give a role another model, write `~/.yapus/state/yapus/codex-roles.json`, a regular file with no permission for group or others:

```json
{
  "format": 1,
  "profile": "/Users/example/.codex",
  "parent": "gpt-6.3-astra",
  "roles": {
    "reader": { "model": "gpt-6.2-sol", "effort": "high" }
  }
}
```

`profile` is your Codex home and `parent` the model of the session; the model names are the ones your Codex lists. A role's line applies while both match the session and its effort is no higher than the session's; otherwise the worker runs on the session's model, with no message. A model other than the session's needs a ChatGPT subscription that Codex confirms and a model that Codex lists at that effort; without either, the start of that worker fails. A file that is malformed, that group or others may read, that you do not own or that names an effort above a role's limit stops every worker and `$orchestra:status` until you repair or remove it. `$orchestra:status` shows what is set and `$orchestra:agent-report` what ran.

### A Planned Change

Keep the plan at `.yapus/plans/<YYYY-MM>/<topic>/plan.md` in the main checkout: orchestra reads it there, also from a linked worktree. Its slices stand in one fenced block:

````md
```yapus-slices
[
  {"id":"S1","files":["src/cache.ts"],"needs":[]},
  {"id":"S2","files":["tests/cache.test.ts"],"needs":["S1"]}
]
```
````

An id is `S` and a number. A slice starts when each slice it needs is finished and that commit is in the branch. The plan goes to the `plan-reviewer` first when its slices change files under more than one top-level directory, a file at the root counting as one, when it names a public interface, when it has a `## Sub-plans` heading or when it has no slices block.

For a slice, open a session in a linked worktree, give the `finisher` the plan, the id of the slice and its files, and apply its proposal as it stands. Stage the files of the slice alone, run its check through `$orchestra:status run --`, start the `diff-reviewer` with the id of the slice, then run `$orchestra:status finish <plan> <slice> <subject>`. The finish commits when the plan is unchanged since its review, or since the finisher ran when it needed none, the proposal was applied word for word, the staged tree is the one that was checked and approved for that slice, nothing else is staged or left unstaged and HEAD is on a branch. When a commit hook changes the commit, the commit stays and the slice is not finished; the refusal says so. An edit of the plan after a slice is finished hides that finish from the slices that need it. The check and the finish are commands that write under `~/.yapus`, so [a sandbox](#writes-outside-the-project) holds both.

### The Shared Decision Archive

Each client keeps its own decision record. `npm run codex:state` can put both into one store under `~/.yapus`. It is a rehearsal: run it with `HOME` and `CLAUDE_CONFIG_DIR` set to copies, not on the records you rely on.

```sh
npm run codex:state -- preview yapus
npm run codex:state -- activate yapus --confirm <digest>
npm run codex:state -- rollback yapus --confirm <id>
```

`yapus` after the action is the name of the marketplace the Claude Code plugins came from; the other name is `inline`. Close every session of both clients first. `preview` changes nothing and prints the digest that `activate` asks for, and lists as `inactive` the settings that another marketplace name would leave unread. `activate` prints the id that `rollback` asks for. While the store is shared, the settings of a session, the role file among them, are read from `~/.yapus/profiles/<id>/.yapus/state/<name>/`. `rollback` prints as `stale` what was written meanwhile and the Codex side lacks afterwards.

All three refuse an installed memento, orchestra, contextus or autonomia of another version than `1.1`, an unattended run that is open, and a home or a configuration directory reached through a symlink; on macOS a directory from `mktemp -d` is one, so resolve it with `realpath` first. `preview` and `activate` also refuse a store that is already shared and records that conflict.

### Upgrade and Remove

```sh
npm run codex -- upgrade "$market" yapus
npm run codex -- remove "$market" ordo
```

`upgrade` rebuilds the market from the checkout and, when the rebuild differs, keeps the earlier one beside it as `<market>.previous-<id>`, which you may delete once the upgrade works. It refuses a market that was edited by hand. Before it changes anything it prints what it selects: any plugin of the name you give that is missing is installed with its hooks, and one you disabled is enabled again. `remove` checks no dependency: remove a plugin that needs another before the one it needs. It leaves the records, the git hooks and the repository setup. With the market directory gone, `remove` and `doctor` say so, and `build` at the same path brings them back. After the last plugin, `codex plugin marketplace remove yapus` takes the market out of Codex.

### Tests of a Checkout

| Command | Runs |
| --- | --- |
| `npm test` | types, lint and every test that needs no client |
| `npm run test:codex:live` | the Codex CLI in throwaway homes against a scripted provider on the machine |
| `npm run test:claude:live` | Claude Code 2.1.348 or 2.1.351 against a scripted provider on the machine, this checkout beside its merge base with `main` |
| `npm run test:comparison` | both clients on three fixed tasks: bare, with ordo, with all five |

One more test moves a decision and a task between the two clients, and needs both on the path: `YAPUS_CODEX_LIVE=1 YAPUS_CLAUDE_LIVE=1 node --test tests/codex/acceptance/clients.test.ts`.

No test calls a model. They show that the hooks are delivered and that fixed edits land; they do not show how a model judges.
