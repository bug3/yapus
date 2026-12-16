---
title: Codex
description: Install the five local Codex plugins, verify their hooks and continue a task across Codex and Claude Code
---

## Codex

This preview runs in your existing local Codex chat. It needs Node 24 or newer, Bash 3.2 or newer and Git 2.42 or newer. Claude Code is optional. The installer checks for Codex CLI `0.178.0` or `0.178.0-alpha.5`. The latter was tested as the CLI bundled with the desktop app. Desktop UI discovery and manual trust still need a separate check.

### Install from a checkout

Use a checkout you have reviewed. Run the following commands in its root. The build uses the TypeScript development dependency. Installed hooks use Node and their packaged files.

```sh
npm ci
market="$HOME/.yapus/market"
mkdir -p "$HOME/.yapus"
npm run codex -- build "$market"
npm run codex -- install "$market" ordo
npm run codex -- doctor "$market" ordo
```

For all five plugins, use `npm run codex -- install "$market" yapus`. The installer resolves each dependency once. It keeps an existing compatible installation. Keep the market directory for future changes.

| Selection | What gets installed |
| --- | --- |
| `ordo` | Ordo alone |
| `memento` | Memento alone |
| `orchestra` | Orchestra alone |
| `contextus` | Orchestra, Memento and Contextus |
| `autonomia` | Orchestra, Memento, Contextus and Autonomia |
| `yapus` | All five through the same installer |

Each package has its own `plugin.json` and owns its own hooks. The suite name selects packages. Direct installation through a local marketplace can omit dependencies. If a component is missing, run the installer with the desired selection and start a fresh session.

### Check trust and readiness

Review the [hook commands](https://learn.chatgpt.com/docs/hooks) in `/hooks` in the CLI or in Hook settings in the desktop app. Check the marketplace, plugin roots and commands. Approve only commands you trust.

With the same Codex profile, both clients kept trust across restarts and a repeat install of unchanged packages. An upgrade can require fresh approval for the affected hooks in both clients. Full Access controls command permissions separately. After approval, restart the client and send a message in the existing conversation. Run `doctor` there to check delivery. A separate terminal can check the installation only.

Try asking Codex to read a TypeScript file. Ordo supplies general rules on startup and selects the rest from the file paths. If the first explicit patch needs new rules, Ordo can decline it once with the rules and ask for a retry. For an opaque script, give the paths explicitly and check the resulting diff. Shell writes cannot always be caught in advance.

Ordo leaves your `AGENTS.md` alone. It reads its packaged standards. Project-specific text in `CLAUDE.md` does not automatically become an Ordo rule. After a successful TypeScript patch, Ordo can flag a direct array read whose declaration still looks mutable. Check whether the function actually mutates the input. This reminder covers common single-parameter functions and never changes code on its own.

### Work in the current chat

Invoke a skill by its qualified name, for example `$ordo:machine`. The CLI reports the following names. Skill availability also depends on the enabled plugins and their current trust state.

| Plugin | Skills |
| --- | --- |
| Ordo | `ordo:machine`, `ordo:upgrade`, `ordo:repo`, `ordo:exclude`, `ordo:include` |
| Memento | `memento:organize`, `memento:upgrade`, `memento:record`, `memento:handoff` |
| Orchestra | `orchestra:write-plan`, `orchestra:status`, `orchestra:switch`, `orchestra:agent-limit`, `orchestra:agent-report`, `orchestra:bug-hunt` |
| Contextus | `contextus:discussion`, `contextus:deep-dive`, `contextus:dive-report` |
| Autonomia | `autonomia:afk` for status, refusal and recovery |

**Ordo.** The optional machine setup changes the global `core.hooksPath`. A Codex-first setup uses `~/.yapus/ordo/hooks/git`. A compatible Claude-first setup keeps its existing location. A foreign path stops installation. Project Git hooks still run. A Codex commit needs an active Ordo thread in the same repository for attribution. Use `exclude` and `include` to toggle Ordo for a project and its linked worktrees.

The optional repository setup uses `.claude/yapus/ordo/` with both clients. Keep that directory in Git. It holds the scope catalog, stamp, language and lint files. TypeScript is the default. Pass `go` for a Go module. Review changes to repository files, scripts and CI before committing. Upgrade refuses dirty targets and keeps project wrappers and custom scopes.

**Orchestra.** A quick change with one file and a decisive check stays in the current chat. For standard work you can edit the lines you read. For deep work, write a plan and review its scope. An independent review uses a fresh read-only [App Server conversation](https://learn.chatgpt.com/docs/app-server). The parent must match its hook registration, worktree, model, provider and tool restrictions. If these checks fail, inspect the refusal before proceeding.

The local MCP server provides `start`, `status`, `result`, `cancel`, `reconnect` and the Contextus `dive` operation. A launch returns a job id. Poll for the terminal result. A lost controller or a changed diff cannot confirm a review. After a restart, inspect unresolved jobs before attempting the same work again. The default budget is 60 managed starts in a session, with at most four outstanding jobs. A shortening turn stays in the same job. Dive stages have their own counts.

Reader and review roles use named source snapshots. The builder and finisher return patch proposals. The plan writer returns a draft. Apply changes and run named checks through the original session's permission flow. Ask `orchestra:status` to run a check with `run -- node --test`, for example. A test that changes the checked tree needs another run. MCP operations likewise stay on the original authorized connection. The helper never grants additional tool access. The web researcher is disabled. Bug hunts use two independent reviews above 333 changed non-test lines when enabled. Equivalence to Claude Code's code review is unmeasured.

Request a setting directly, for example `$orchestra:agent-limit 10`, `$orchestra:switch off` or `$orchestra:bug-hunt on --global`. An explicit session setting wins. Switching Orchestra off also quiets prompt recording. Before switching it back on, finish any work already in progress.

Orchestra checks the CLI version recorded by the calling thread. A desktop hook can supply the path of the bundled executable. Optional MCP registrations are disabled in the worker process only. A required server, an unknown model or unverified isolation stops the launch. Reviewers receive up to 32 lines of context on each side of a change. A compact diff with three lines of context is used if necessary to fit 128 KiB. An incomplete diff cannot be approved.

**Project memory.** Memento lists general rules on startup. When both Memento and Orchestra are active for the same turn, a matching `gh` command or managed launch also supplies its project rule to the main chat. Use the same quoted `event` field as Claude Code, such as `event: "launch orchestra:reader"`. A repeated call gets a pointer to a rule already shown. A tool response or a question box without a verified chat line cannot approve a decision.

**Contextus.** Discussion checks the same point kinds and agreement text as Claude Code. It asks at most five open questions per batch. Type the displayed approval line after reviewing the text. The exact line and the agreement digest must match. A correction invalidates the old approval. A dive for a plan with an existing agreement checks that approval and checks it again before writing the findings. Changed sources also require a fresh check. Repository dives take 3 to 12 questions with named files, check each cited claim in a fresh conversation and allow one follow-up round with at most four more questions. The parent writes a new `research_<digest>.md` under the selected plan. A matching source shows support for a claim. It cannot establish that the source itself is correct.

Keep questions distinct and group related files under the same question. A verifier can consult those files together. An exact duplicate claim over the same snapshot reuses its check. A follow-up must name an unresolved question and stay within its paths. A verifier with missing facts and a positive verdict gets one chance to clarify in that conversation. Unresolved evidence stays unverified. A lost launch reply requires reconciliation. `dive-report` lists unknown launches separately.

**Autonomia.** A new unattended run is refused because these clients do not establish the effective writer and descendant boundaries together with billing. Restore and double undo were exercised in disposable repositories. Do not rely on this preview to leave a writer unattended. Undo affects changes made after the handoff, including human edits. A second undo returns to the state that the first replaced.

A restricted shell can prevent changes to Git metadata. A stopped run may still have a Git marker. Review the run status and the permissions of the original checkout before issuing a fresh `$autonomia:afk off`. Undo requires a separate explicit `$autonomia:afk undo RUN` in that checkout. Inspect the recovery report after any interruption.

### Choose role models

The parent sets an upper bound on effort. By default each worker uses the parent's model. Reader, builder, finisher, plan-writer, plan-reviewer, bug-hunter and research-writer cap effort at high. The diff-reviewer caps it at medium. Both plan and diff reviews have a six-minute limit. Runner and MCP operator rely on evidence from the parent. The web role remains disabled.

Use `orchestra:status` for the configured preferences and `orchestra:agent-report` for recorded selections. The optional `codex-roles.json` belongs in your personal Yapus settings directory, normally `~/.yapus/state/yapus/`. Keep it private. It must be a regular file. Replace the example profile with the absolute path to your Codex home.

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

This selection applies only when the profile and parent model match and the caller permits at least high effort. A different worker model requires a verified ChatGPT subscription and a supported model and effort in its catalog. Check the plan's usage limits before switching. A missing selection keeps the parent model within the role's effort cap. An unsupported selection fails explicitly. Remove the file to restore the defaults. This does not change the model in the main chat.

### Finish a planned change

Keep the main plan under `.yapus/plans/YYYY-MM/topic/plan.md`. Give each slice an id, the files it can change and the other slices it depends on. The following fenced block inside the plan allows two independent checks after the implementation.

````md
```yapus-slices
[
  {"id":"S1","files":["src/cache.ts"],"needs":[]},
  {"id":"S2","files":["tests/cache.test.ts"],"needs":["S1"]},
  {"id":"S3","files":["docs/cache.md"],"needs":["S1"]}
]
```
````

Start a thread in a linked worktree for the selected slice. Give the plan reviewer the plan path first when review is required. The finisher needs the plan path, slice id and allowed files. Apply its proposal in the parent with `apply_patch`. Stage only the slice, run its named check through `orchestra:status` and request a fresh diff review with the same slice id. When you have authorized a local commit, use `orchestra:status finish PLAN SLICE SUBJECT`. The operation requires the current plan, the applied proposal, the tested tree and an independent approval. A subsequent edit needs another review.

### Continue a task

Memento stores prompts under `.yapus/sessions/`, alongside the project's `.yapus/plans/` and `.yapus/memory/`. Project records are scoped to the real common Git directory. Run commands in the worktree where the thread started. Independent clones stay separate. Machine records under `~/.yapus/` include session receipts, review jobs and private checkpoints. They may contain sensitive project information. Keep them out of version control.

1. Ask Memento to save a checkpoint for the task with the prompt line number, completed step, next action and related decision ids. Run a named check first if its result should travel with the checkpoint.
2. After the writers finish, release that job and generation. In Claude Code, an explicit request to hand work to Codex supplies the checkpoint and release commands.
3. In the target chat, name the source client and session id, or describe the subject. For example, say "Continue the cache expiry change from Claude." If several tasks match, select the intended source and task before claiming it.
4. Verify the current branch, worktree, index, local files and plan. Repeat stale or unknown checks. A claim transfers ownership and the remaining allowance. Older instructions supply context only.

The handoff skill can search, show, claim, checkpoint and release work. An explicit history lookup uses only the selected project's local history. It does not resume a prior thread or start a model to read it. Name the source with `session ID` if the message also contains a task UUID. Two conflicting session IDs need clarification. A missing transcript or answer stays unknown. The `work` memory folder is for future work.

### Optional shared decision archive

Existing Claude-only installations keep their current configuration. The preview supports an offline migration rehearsal. Use disposable copies to validate it before considering real data. Keep all old writers and AFK runs closed. Set `CLAUDE_CONFIG_DIR` to the intended test configuration, or use its default under the test home. The last argument of the preview names the installation origin, usually `yapus` or `inline`.

```sh
npm run codex:state -- preview yapus
```

Review the source, file and decision counts and digest. In the same isolated environment, explicit activation uses `npm run codex:state -- activate yapus --confirm DIGEST`. Keep the printed backup location and activation id. To return to the original layout, use `npm run codex:state -- rollback yapus --confirm ID`. A changed source, incompatible writer or conflicting archive blocks the operation. Never merge monthly row numbers by hand.

### Upgrade and remove

```sh
npm run codex -- upgrade "$market" yapus
npm run codex -- doctor "$market" yapus
npm run codex -- remove "$market" ordo
```

Upgrade checks the prior build and keeps the previous marketplace when it changes. Review the new hook commands. Remove a dependent plugin before removing a component it uses. Use `remove "$market" yapus` for all five. Plugin removal leaves the shared history, optional Git hooks and repository setup in place. Before removing the marketplace, verify its location with `codex plugin marketplace list` and remove the local reference with `codex plugin marketplace remove yapus`.

### Verify a checkout

Run `npm test` for type, lint, repository and offline behavior checks. With the pinned CLI available, `npm run test:codex:live` exercises disposable installations and a scripted loopback Responses provider. `npm run test:claude:live` compares Claude Code 2.1.348 on the base and candidate with a local Messages provider. `npm run test:comparison` runs both clients twice on each of three fixed examples, bare, with Ordo and with all five plugins. These tests measure delivery, elapsed time and fixed edits. They do not measure model judgment or the desktop UI.

With both pinned clients on the path, run the cross-client test from a clean checkout. The fixture uses temporary profiles, a synthetic decision archive and local scripted providers. It checks the decision, its correction, two transfers and rollback.

```sh
YAPUS_CODEX_LIVE=1 YAPUS_CLAUDE_LIVE=1 node --test tests/codex/acceptance/clients.test.ts
```
