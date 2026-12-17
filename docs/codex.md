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
| **memento** | the record of what you typed and decided, the project memory, the handoff of a task between Codex and Claude Code | a handoff found from any wording; a decision record on a machine where Claude Code keeps one |
| **orchestra** | the size class of a task, managed workers that read, review and propose a change, the plan of deep work, the review before a turn ends | the web researcher; Codex's own subagent tools while orchestra is on |
| **contextus** | the discussion before a plan, the research of a repository with each claim checked | research on the web |
| **autonomia** | the refusal of a start, with its reason | an unattended run |

### Install

Run these in the root of a checkout you have read. The build needs the checkout's development dependencies; the installed hooks run without them.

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

`build` writes a directory that does not exist yet, under a parent that does. Keep the market directory: `upgrade` rebuilds it from the checkout. An install leaves a plugin as it is when it is enabled at the same version with the same files.

After an install the hooks wait for your review: `/hooks` in the CLI lists the hook commands of each plugin. Read them, allow the ones of the yapus plugins, start a new session and send one message. `doctor`, run from that session, says for each plugin whether a hook of it left its mark in the session; run from another terminal, it can say only what is installed.

In a session, call a skill by its full name, such as `$ordo:machine`:

| Plugin | Skills |
| --- | --- |
| ordo | `ordo:machine`, `ordo:upgrade`, `ordo:repo`, `ordo:exclude`, `ordo:include` |
| memento | `memento:organize`, `memento:upgrade`, `memento:record`, `memento:handoff` |
| orchestra | `orchestra:write-plan`, `orchestra:status`, `orchestra:switch`, `orchestra:agent-limit`, `orchestra:agent-report`, `orchestra:bug-hunt` |
| contextus | `contextus:discussion`, `contextus:deep-dive`, `contextus:dive-report` |
| autonomia | `autonomia:afk` |

### Writes Outside the Project

yapus keeps its records under `~/.yapus`: what you decided, the tasks handed over, the settings and the checks of a session. The hooks write there. A command that Codex runs through its shell tool is held by the session's sandbox: with `workspace-write`, which lets a command write in the project, the temporary directory and `/tmp`, the write to `~/.yapus` is refused. Most skills that set or record something are such commands: `$orchestra:agent-limit`, `$orchestra:switch`, `$orchestra:status run --` and `finish`, `$memento:record`, the `checkpoint`, `release` and `claim` of `$memento:handoff` and the ok of `$contextus:discussion` among them.

On macOS a command of memento, orchestra, contextus or autonomia then names the path that was refused and asks you to approve that one command outside the sandbox and run it again; a command of ordo gives the error as it came. To let every command of a session write the store instead, name it a writable root in your Codex `config.toml`:

```toml
[sandbox_workspace_write]
writable_roots = ["/Users/example/.yapus"]
```

### ordo

ordo gives the general standards at the start of a session and picks the others by the files a patch names. When a patch arrives before the standards for its files, ordo declines it once with them and asks for the patch again; standards that do not fit the denial come with the retry, and any still left out are named. A patch that adds an em dash, an en dash or another Unicode dash to a Markdown file is declined every time, a `research_<digest>.md` file aside; in a project you turned off with `$ordo:exclude`, ordo checks nothing. A write that a shell command makes is not always seen: name the files, and read the diff.

`$ordo:machine` installs the git hooks for the machine. It sets the global `core.hooksPath` only when none is set, to `~/.yapus/ordo/hooks/git`. A machine that Claude Code set up first keeps its hooks, at the same ordo version, and a hooks path of another tool stops the install. A commit by Codex gets the trailer `Assisted-by: Codex` only from a session that ordo saw start in the same repository: from a session started elsewhere the commit gets no trailer and the branch name is not checked, and when the folder a session started in is gone, its commit is refused with the way out.

`$ordo:repo` sets a repository up as it does in Claude Code, for both clients: the lint and type configuration and a CI workflow at the root, its own files under `.claude/yapus/ordo/`. TypeScript is the default, Go comes with the argument `go`. It refuses to replace a file with uncommitted changes, and a first setup removes an older ESLint or golangci-lint configuration. Run again in a repository it has set up, it upgrades the setup: it keeps the project's scopes and the TypeScript wrappers `eslint.config.ts` and `tsconfig.json`, and writes the other files again, a root `.golangci.yml` among them. `$ordo:upgrade` upgrades the hooks of the machine, not a repository.

### memento

memento records what you type under `.yapus/sessions/` of the main checkout, also from a linked worktree, and lists up to 12 entries of the project memory at the start. A decision counts when a line you typed carries it; the answer of a tool or of a question box alone does not. On a machine where Claude Code's yapus already keeps a decision record, Codex records no decision until both are in [one store](#the-shared-decision-archive): `$memento:record` and the ok of `$contextus:discussion` are refused with `An existing Claude archive requires a verified migration first`.

`$memento:handoff` moves a task between sessions of the two clients on one machine. In the session that gives the task up:

1. `checkpoint` saves where the task stands: the prompt it began with, the step done, the next step and the decisions it rests on. On Codex it is refused while a managed worker runs, as `release` is, the conversations of a deep dive aside.
2. `release` gives the task up.

In the session that takes it, `search` and `show` find the task and `claim` takes it. A claim needs the branch and the worktree the checkpoint was made in, and a task that was released; otherwise the session may read the task and not write. A name selects a task by its full text, which the list may show shortened; a name that is the full text of more than one task, or the full text of none and what the list shows of more than one, is refused with their ids. A claim also looks for the copy of the plan the checkpoint signed, under each checkout a session of the task worked in: it names the copy it found and is refused when none matches.

memento starts these by itself only on fixed words. On Codex, a session looks for a task when a prompt holds one of `resume`, `continue`, `pick up`, `devam`, `devral`, `sürdür` or `kaldığımız` and names `claude`, `codex` or one session id. In Claude Code, memento acts only on a prompt that names `codex`: with one of those words it looks for the task, and with one of `devret`, `aktar`, `handoff` or `hand off` it offers `checkpoint` and `release`. For any other wording, call the skill.

### orchestra

orchestra has the session rate a task `quick`, `standard` or `deep`, as in Claude Code. A change is `quick` when its approach is decided, it touches one file with one check, carries no risk and changes at most 150 lines; the session makes it itself. Beyond that the session may still edit lines it has read, and independent work goes to managed workers, each a separate Codex conversation that orchestra starts and follows through its tools `start`, `status`, `result`, `cancel` and `reconnect`. A worker starts only from a session whose Codex it can verify: the same CLI version, the session's provider and no service tier set. While orchestra is on, Codex's own `spawn_agent`, `spawn_agents_on_csv` and `resume_agent` are denied.

| Worker | Returns |
| --- | --- |
| `reader`, `plan-reviewer`, `diff-reviewer`, `bug-hunter` | an answer from the sources or the diff it was given, read-only |
| `builder`, `finisher` | a patch as a proposal |
| `plan-writer` | a plan as a draft |
| `runner`, `mcp-operator` | no worker |
| `web-researcher` | no worker, switched off |

The session applies a proposal itself with `apply_patch`, and does the work of a `runner` or an `mcp-operator` itself: a check runs as `$orchestra:status run -- <command>`, within 10 minutes. A session may start 60 workers unless you set another limit, a start that failed counting too, at most four at a time, and two that would change the same file do not run together; the conversations of a deep dive are counted in neither limit. `$orchestra:agent-limit 10`, `$orchestra:switch off` and `$orchestra:bug-hunt on --global` set what their names say, each typed as a message of its own.

**The review before a turn ends.** When a session that began on a clean tree has changed more than 150 lines, files not yet tracked among them, orchestra holds the end of the turn once and asks for a `diff-reviewer` APPROVE of the tree as it stands; a change that lies wholly under `.yapus/plans/` is exempt, and the commits of finished slices are not counted while no other commit came before them. A new file that cannot be read within 1 MiB, or within 4 MiB for all new files, counts as a large change and is named. A session that began on a tree with changes is left out, and says so once. With the bug hunt on, a change of more than 333 lines since the session began, finished slices among them, also needs two `bug-hunter` reviews; tests, Markdown, JSON, lock files and what lies under `.yapus/` are not counted. Whether these find what Claude Code's `/code-review` finds was not measured.

A review reads the diff with 32 lines around each change, and with three when that passes 128 KiB. No review runs on an empty diff, a binary file, a path that is not UTF-8, a file not yet tracked, an unmerged path, a path Git was told to skip or to assume unchanged, a submodule that is dirty, linked, without a commit or staged in part, a diff still past 128 KiB, or a change that holds a private path: `.env`, `.env.<name>`, `.envrc`, `*.pem`, `*.key` and what yapus keeps under `.yapus/sessions/`, `.yapus/memory/` and `.yapus/afk/`. The refusal says why, but for a binary diff, an incomplete one and one still too large, which share the line `Cannot review an incomplete or binary diff`; a change with no review stays unapproved.

**With the switch off**, orchestra starts no worker and holds no turn, and memento stops recording prompts, listing the memory and looking for a handoff. The check of `gh` commands, the one Claude Code has, runs either way. A worker that still runs can be asked for its status and its result and cancelled, from the session that started it.

### contextus

`$contextus:discussion` settles a deep work with you before its plan, by the point kinds and the agreement form of Claude Code, with at most five questions at a time. It shows a line for your ok; type that line as shown. A change to the agreement after your ok needs a new one.

`$contextus:deep-dive` researches the repository for a plan: 3 to 12 questions that name their files, each answered in a conversation of its own with up to eight claims, each claim then checked against its source in another, and one more round of up to four questions. The result is `research_<digest>.md` beside the plan. A source that matches a claim shows that the claim is in the source, not that the source is right. When a stage that may have started ends with no answer, the dive stops and the same dive cannot be started again, since a worker may have run; `$contextus:dive-report` shows which.

### autonomia

No unattended run starts on Codex: the client gives yapus no way to confirm who writes during a run, which processes a command leaves behind and what the run is billed to. `$autonomia:afk` refuses a start and says so. With no run, there is nothing to stop or to undo.

### Role Models

A worker runs on the session's model at no higher effort: `high` at most, `medium` for the diff reviewer. When Codex gives no effort for the session, no worker starts. To give a role another model, write `~/.yapus/state/yapus/codex-roles.json`, a regular file with no permission for group or others:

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

An id is `S` and a number. A slice starts when each slice it needs is finished and that commit is in the branch. The session that works on a slice needs a GO of the `plan-reviewer` first, which you start in that session, when the plan's slices change files under more than one top-level directory, a file at the root counting as one, when its text holds the words `public interface` or `public API`, when it has a `## Sub-plans` heading or when it has no slices block.

For a slice, open a session in a linked worktree, give the `finisher` the plan, the id of the slice and its files, and apply its proposal as it stands. Stage the files of the slice alone, run its check through `$orchestra:status run --`, start the `diff-reviewer` with the id of the slice, then run `$orchestra:status finish <plan> <slice> <subject>`. The finish commits when the plan is unchanged since its review, or since the finisher ran when it needed none, the proposal was applied with no change but its paths, which a session that started in a subdirectory writes from there, the staged tree is the one the check ran on and the review approved for that slice, nothing else is staged or left unstaged and HEAD is on a branch. When a commit hook changes the committed tree, the commit stays and the slice is not finished; the refusal says so. An edit of the plan after a slice is finished hides that finish from the slices that need it. The check and the finish are commands that write under `~/.yapus`, so [a sandbox](#writes-outside-the-project) holds both.

### The Shared Decision Archive

Claude Code keeps its decision record under its configuration directory, and Codex keeps one under `~/.yapus` only where Claude Code has none. `npm run codex:state` can put both into one store under `~/.yapus`. It is a rehearsal: run it with `HOME` and `CLAUDE_CONFIG_DIR` set to copies, not on the records you rely on.

```sh
npm run codex:state -- preview yapus
npm run codex:state -- activate yapus --confirm <digest>
npm run codex:state -- rollback yapus --confirm <id>
```

`yapus` after the action is the name of the marketplace the Claude Code plugins came from; the other name is `inline`. Close every session of both clients first. `preview` changes nothing and prints the digest that `activate` asks for, and lists as `inactive` the settings that another marketplace name would leave unread. `activate` prints the id that `rollback` asks for. While the store is shared, the settings of a session, the role file among them, are read from `~/.yapus/profiles/<id>/.yapus/state/<name>/`. `rollback` prints as `stale` what was written meanwhile and the Codex side lacks afterwards.

All three refuse a memento, orchestra, contextus or autonomia that Claude Code has installed at another version than `1.1`, an unattended run that is open, and a home or a configuration directory reached through a symlink; on macOS a directory from `mktemp -d` is one, so resolve it with `realpath` first. `preview` and `activate` also refuse a store that is already shared and records that conflict.

### Upgrade and Remove

```sh
npm run codex -- upgrade "$market" yapus
npm run codex -- remove "$market" ordo
```

Every action of `npm run codex` but `build` first checks that the Codex CLI is at the version named above. `upgrade` rebuilds the market from the checkout and, when the rebuild differs, keeps the earlier one beside it as `<market>.previous-<id>`, which you may delete once the upgrade works; an upgrade that fails after that names the one it kept and may leave the new market in place with some plugins already updated, so run `doctor` before you try again. It refuses a market that was edited by hand. Before it changes anything it prints what it selects: any plugin of the name you give that is missing is installed with its hooks, and one you disabled is enabled again. `remove` checks no dependency: remove a plugin that needs another before the one it needs. It leaves the records, the git hooks and the repository setup. With the market directory gone, `remove` and `doctor` say so, and `build` at the same path brings them back. After the last plugin, `codex plugin marketplace remove yapus` takes the market out of Codex.

### Tests of a Checkout

| Command | Runs |
| --- | --- |
| `npm test` | types, lint and every test that needs no client |
| `npm run test:codex:live` | the Codex CLI in throwaway homes against a scripted provider on the machine |
| `npm run test:claude:live` | Claude Code 2.1.348, 2.1.351 or 2.1.352 against a scripted provider on the machine, this checkout beside its merge base with `main` |
| `npm run test:comparison` | both clients on three fixed tasks: bare, with ordo, with all five |

One more test moves a decision and a task between the two clients, and needs both on the path: `YAPUS_CODEX_LIVE=1 YAPUS_CLAUDE_LIVE=1 node --test tests/codex/acceptance/clients.test.ts`.

No test calls a model. They show that the hooks are delivered and that fixed edits land; they do not show how a model judges.
