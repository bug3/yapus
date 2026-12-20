---
title: Codex
description: Install the five yapus plugins for the Codex CLI from a checkout, see what each one does there and where the preview stops
---

## Codex

The five plugins also run in the Codex CLI, as a preview that you build and install from a checkout of this repository. The standards, the reviews of a change, the project memory and the research of a repository work there; the row of each plugin below names what it does not do there, and its section says more: [ordo](#ordo), [memento](#memento), [orchestra](#orchestra), [contextus](#contextus), [autonomia](#autonomia). Each plugin is described for Claude Code on its own page: [ordo](/ordo), [memento](/memento), [orchestra](/orchestra), [contextus](/contextus), [autonomia](/autonomia).

The preview needs Node 24 or newer, bash 3.2 or newer, git 2.42 or newer and a Codex CLI with plugin and app-server support. You can update the CLI without waiting for a new yapus release. The windows of the Codex desktop app, such as its plugin and hook settings, were not tried. Claude Code is not needed.

### What Works

| Plugin | On Codex | Not on Codex |
| --- | --- | --- |
<!--@include: ./codex/ordo.md#row-->
<!--@include: ./codex/memento.md#row-->
<!--@include: ./codex/orchestra.md#row-->
<!--@include: ./codex/contextus.md#row-->
<!--@include: ./codex/autonomia.md#row-->

### Install

Run these in the root of a checkout you have read. The build needs the checkout's development dependencies; the installed hooks run without them.

```sh
npm ci
market="$HOME/.yapus/marketplaces/codex"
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

Every market command takes this directory. `build` writes `current/` in it, which must not exist yet. Keep the market directory: `upgrade` rebuilds it from the checkout. An install leaves a plugin as it is when it is enabled at the same version with the same files.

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

On macOS a command of memento, orchestra, contextus or autonomia then names the path that was refused and asks you to approve that one command outside the sandbox and run it again; a command of ordo gives the error as it came.

To let the commands that record write without asking, add `--writable-roots` to `install` or `doctor`:

```sh
npm run codex -- doctor "$market" yapus --writable-roots
```

It grants two folders of `~/.yapus` as writable roots of the sandbox: the decision record `user-data/decisions/` and the project records `user-data/projects/`. It creates them, copies `config.toml` of your Codex home to `config_<time>.toml` beside it, then writes these lines at its end:

```toml
# yapus store roots: begin
[sandbox_workspace_write]
writable_roots = ["/Users/example/.yapus/user-data/decisions", "/Users/example/.yapus/user-data/projects"]
# yapus store roots: end
```

A second run changes nothing; a run over lines an earlier version wrote between the markers rewrites them and says so. When `config.toml` already holds a `[sandbox_workspace_write]` table of its own, it writes nothing and prints the folders to add to that table's `writable_roots` yourself. Without the flag nothing is written, and `doctor` names the folders not granted and the flag.

New sessions take the roots. `$memento:record` and the `checkpoint`, `release` and `claim` of `$memento:handoff` then write without asking. Every command of such a session may write the two folders, a command of the model's own among them, and so may change what the project records hold beside the tasks handed over: the receipts of finished slices, which the review of a stop and the order of slices read, and the state of an afk run. The commands that also write the session records under `runtime/codex/` still ask for approval as above, since those records hold what yapus's hooks and checks read as proof: `$orchestra:status run --`, the ok of `$contextus:discussion` and the commands of autonomia among them. The settings stay out too: `$orchestra:agent-limit`, `$orchestra:switch` and `$orchestra:bug-hunt` still ask, and the commit of `$orchestra:status finish` asks as well, since the sandbox keeps `.git` read-only. To take the roots out, delete the lines from `# yapus store roots: begin` to `# yapus store roots: end`.

### ordo

<!--@include: ./codex/ordo.md#section-->

### memento

<!--@include: ./codex/memento.md#section-->

### orchestra

<!--@include: ./codex/orchestra.md#section-->

### contextus

<!--@include: ./codex/contextus.md#section-->

### autonomia

<!--@include: ./codex/autonomia.md#section-->

### Role Models

A worker runs on the session's model at no higher effort: `high` at most, `medium` for the diff reviewer. When Codex gives no effort for the session, no worker starts. To give a role another model, write `~/.yapus/user-data/state/codex/<profile>/yapus/global/orchestra/codex-roles.json`, `<profile>` being `default` for `~/.codex` and the sha256 of the real path of `CODEX_HOME` when that names another home, a regular file with no permission for group or others:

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

Keep the plan at `.yapus/plans/<YYYY-MM>/<topic>/plan.md`, or a deep sub-plan's at `sub-plans/<part>/plan.md` inside its master's directory, in the main checkout: orchestra reads it there, also from a linked worktree. Its slices stand in one fenced block:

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

### Upgrade and Remove

<!--@include: ./quick-start.md#update-->

```sh
npm run codex -- upgrade "$market" yapus
npm run codex -- remove "$market" ordo
```

`upgrade` rebuilds the market from the checkout and, when the rebuild differs, keeps the earlier one as `previous/<id>/` in the market directory, which you may delete once the upgrade works; an upgrade that fails after that names the one it kept and may leave the new market in place with some plugins already updated, so run `doctor` before you try again. It refuses a market that was edited by hand. Before it changes anything it prints what it selects: any plugin of the name you give that is missing is installed with its hooks, and one you disabled is enabled again. `remove` checks no dependency: remove a plugin that needs another before the one it needs. It leaves the records, the git hooks and the repository setup. With the market directory gone, `remove` and `doctor` say so, and `build` at the same path brings them back. After the last plugin, `codex plugin marketplace remove yapus` takes the market out of Codex.

### Tests of a Checkout

| Command | Runs |
| --- | --- |
| `npm test` | types, lint and every test that needs no client |
| `npm run test:codex:live` | the Codex CLI in throwaway homes against a scripted provider on the machine |
| `npm run test:claude:live` | Claude Code 2.1.348, 2.1.351 or 2.1.352 against a scripted provider on the machine, this checkout beside its merge base with `main` |
| `npm run test:comparison` | both clients on three fixed tasks: bare, with ordo, with all five |

One more test moves a decision and a task between the two clients, and needs both on the path: `YAPUS_CODEX_LIVE=1 YAPUS_CLAUDE_LIVE=1 node --test tests/codex/acceptance/clients.test.ts`.

No test calls a model. They show that the hooks are delivered and that fixed edits land; they do not show how a model judges.
