---
title: Codex
description: Install the five yapus plugins for the Codex CLI from a checkout, see what each one does there and where the preview stops
---

## Codex

The five plugins also run in the Codex CLI, as a preview that you build and install from a checkout of this repository. See the Codex commands and limits for [ordo](#ordo), [memento](#memento), [orchestra](#orchestra), [contextus](#contextus) and [autonomia](#autonomia). For Claude Code, see [ordo](/ordo), [memento](/memento), [orchestra](/orchestra), [contextus](/contextus) and [autonomia](/autonomia).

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
| memento | `memento:organize`, `memento:record`, `memento:handoff` |
| orchestra | `orchestra:write-plan`, `orchestra:status`, `orchestra:switch`, `orchestra:agent-limit`, `orchestra:agent-report`, `orchestra:bug-hunt`, `orchestra:hybrid` |
| contextus | `contextus:discussion`, `contextus:deep-dive`, `contextus:dive-report` |
| autonomia | `autonomia:afk` |

### Writes Outside the Project

yapus keeps its records under `~/.yapus`: what you decided, the tasks handed over, the settings and the checks of a session. The hooks write there. A command that Codex runs through its shell tool is held by the session's sandbox: with `workspace-write`, which lets a command write in the project, the temporary directory and `/tmp`, the write to `~/.yapus` is refused. Most skills that set or record something are such commands: `$orchestra:agent-limit`, `$orchestra:switch`, `$orchestra:hybrid`, `$orchestra:status run --` and `finish`, `$memento:record`, the `checkpoint`, `release` and `claim` of `$memento:handoff` and the ok of `$contextus:discussion` among them.

On macOS a command of memento, orchestra, contextus or autonomia then names the path that was refused and asks you to approve that one command outside the sandbox and run it again; a command of ordo gives the error as it came.

To let `$memento:record` write your decisions without asking, add `--writable-roots` to `install` or `doctor`:

```sh
npm run codex -- doctor "$market" yapus --writable-roots
```

It grants one folder of `~/.yapus` as a writable root of the sandbox: the decision record `user-data/decisions/`. It creates it, copies `config.toml` of your Codex home to `config_<time>.toml` beside it, then writes these lines at its end:

```toml
# yapus store roots: begin
[sandbox_workspace_write]
writable_roots = ["/Users/example/.yapus/user-data/decisions"]
# yapus store roots: end
```

A second run changes nothing; a run over lines an earlier version wrote between the markers rewrites them and says so. When `config.toml` already holds a `[sandbox_workspace_write]` table of its own, it writes nothing and prints the folder to add to that table's `writable_roots` yourself. Without the flag nothing is written, and `doctor` names the folder and the flag when the folder is not granted.

New sessions take the grant, and `$memento:record` then writes without asking. Its cost: a command the model writes itself can then add or change rows of your decision record, among them the agreement row that the ok of `$contextus:discussion` reads. Every other write to `~/.yapus` from the sandbox still asks for approval as above, since the other folders hold what yapus's hooks and checks read as proof, your settings or your rules: the handoff's `checkpoint`, `release` and `claim`, `$orchestra:status run --` and `finish`, `$orchestra:agent-limit`, `$orchestra:switch`, `$orchestra:bug-hunt`, the ok of `$contextus:discussion` and the commands of autonomia among them. To take the grant out, delete the lines from `# yapus store roots: begin` to `# yapus store roots: end`.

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

Orchestra uses your matching role entry first, then the shipped default for the session's model, then the session's model itself. Only `gpt-6.3-astra` has shipped defaults. Prices below are standard API rates in USD per million tokens for short contexts and uncached input.

| Role with an Astra parent | Model | Effort limit | Input | Output |
| --- | --- | --- | ---: | ---: |
| `reader`, `web-researcher` | `gpt-6-luna` | `high` | $0.10 | $0.50 |
| `runner` | `gpt-6-luna` | `low` | $0.10 | $0.50 |
| `builder` | `gpt-6.2-sol` | `high` | $2 | $10 |
| `diff-reviewer` | `gpt-6.3-astra` | `medium` | $8 | $40 |
| Other managed roles | `gpt-6.3-astra` | `high` | $8 | $40 |

The session's effort also limits each worker. When Codex gives no effort, no worker starts. The `mcp-operator` role of `start` looks up a tool call the main agent made in the session and takes no launch; the native `orchestra:mcp-operator` worker takes one.

In a deep dive, `reader` gathers repository evidence and `web-researcher` gathers web evidence.
Repository claims use the `research-writer` model for verification and clarification, while web
claims use the `web-researcher` model for both tasks and `research-writer` checks coverage in both
lanes. The research ID includes the selection for each stage. An unfinished dive on the same
questions and sources can block a new start after you change models.

To change one role, create `~/.yapus/user-data/state/codex/<profile>/yapus/global/orchestra/codex-roles.json`. Use `default` for `~/.codex` or the SHA-256 of the real path of another `CODEX_HOME` for `<profile>`. This example selects Sol for the reader.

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

Set `profile` to your Codex home and `parent` to the session's model. Both must match for the settings to apply. Orchestra skips an entry whose effort exceeds the session's. To restore one role to the session's model, name that model in the entry. To turn off all shipped defaults and keep your entries, add `"defaults": false` alongside `"roles"`.

A model change requires a ChatGPT subscription that Codex can verify. If the account lacks a shipped model at the selected effort, Orchestra falls back to the session's model and records the change in the job. If you named the unavailable model yourself, the worker fails to start.

Use a regular file you own with no group or other permissions. A malformed file, a link, invalid permissions or an effort above a role's limit blocks workers and `$orchestra:status` until you repair or remove the file. Use `$orchestra:status` to see your settings and `$orchestra:agent-report` to see what ran.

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

For a slice, open a session in a linked worktree, give the `finisher` the plan, the id of the slice and its files, and land its job with the `land` command its result names, or, when it returns a proposal, apply that as it stands. When it returns questions, settle them and start one job for the whole slice again; a patch beside the questions is a preview, not to be applied. Stage the files of the slice alone, run its check through `$orchestra:status run --`, start the `diff-reviewer` with the id of the slice, then run `$orchestra:status finish <plan> <slice> <subject>`. The finish commits when the plan is unchanged since its review, or since the finisher ran when it needed none, the job's commit was landed with no change, or the proposal applied with no change but its paths, which a session that started in a subdirectory writes from there, the staged tree is the one the check ran on and the review approved for that slice, nothing else is staged or left unstaged and HEAD is on a branch. When a commit hook changes the committed tree, the commit stays and the slice is not finished; the refusal says so. An edit of the plan after a slice is finished hides that finish from the slices that need it. The check and the finish are commands that write under `~/.yapus`, so [a sandbox](#writes-outside-the-project) holds both.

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
| `npm run test:claude:live` | a Claude Code version that `tests/codex/fixtures/claude/install-claude.ts` lists as verified, against a scripted provider on the machine, this checkout beside its merge base with `main` |
| `npm run test:comparison` | both clients on three fixed tasks: bare, with ordo, with all five |

One more test moves a decision and a task between the two clients, and needs both on the path: `YAPUS_CODEX_LIVE=1 YAPUS_CLAUDE_LIVE=1 node --test tests/codex/acceptance/clients.test.ts`.

No test calls a model. They show that the hooks are delivered and that fixed edits land; they do not show how a model judges.
