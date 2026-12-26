<!-- #region row -->
| **orchestra** | the size class of a task, managed workers that read, review, research the web, run checks and commit a change in a folder of their own or propose it, the plan of deep work, the review before a turn ends | native launches other than the MCP operator |
<!-- #endregion row -->

<!-- #region section -->
#### Hybrid mode

Codex stays the main agent. To ask Claude Code for a second opinion, type `$orchestra:hybrid on` on its own, then try “Ask Claude to design tests from the interface in src/parser.ts.” The switch is off by default. Use `$orchestra:hybrid off` to stop new tasks. Append `--global` to either choice to set the default for your Codex profile. A session choice wins. Turning Orchestra off suspends hybrid work.

**What leaves the machine.** Anthropic receives the brief, including any of your words in it, and the selected file contents. A bug hunt sends the whole diff. A web task sends a public question and can run web searches. Orchestra refuses a task whose files or diff hold private state or a credential file it knows by name, such as `.env`, `.npmrc`, `.pypirc` or an SSH key, and names each one. Of `.claude` it sends only the Markdown files under `agents`, `commands`, `rules` and `skills`. It does not look for secrets inside other files, so keep them out of briefs, files and diffs. Check your account's extra usage setting before enabling hybrid mode. The subscription check cannot tell whether you have enabled extra spending.

Install the Claude CLI on `PATH` and sign in to a Claude subscription. The CLI must support [restricted mode and safe mode](https://code.claude.com/docs/en/cli-reference). Orchestra checks the login before each task and passes no API keys or provider overrides from the shell. It passes `CLAUDE_CONFIG_DIR`, the `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY` settings and `NODE_EXTRA_CA_CERTS`. A proxy address that holds a user name or password is left out, because Orchestra records these values in a file of the session. Claude runs in a fresh directory with session saving off. Local settings, tools that run commands and MCP tools are disabled. Organization policies and managed hooks can still apply.

Type `$orchestra:hybrid` for the effective choice, readiness and counts by use. A failed login, a limit or a missing CLI leaves Codex to continue. Check `$orchestra:agent-report` for the job ID, duration and verdict. Each task takes an Orchestra launch. A failed subscription check returns the launch. The main agent chooses when to ask Claude and checks its answer. When the files or the diff change after Claude read them, or can no longer be read, the answer comes back marked `stale` with its text, and a stale patch is refused. A task ends after 10 minutes, a `hands` task after 30. An answer longer than 12,000 characters is cut there and names the file that holds the whole of it.

Keep the same account active during a task. The CLI checks the subscription and executes the task in separate processes. A login change between them can change the account that receives the task. Web tasks accept only the exact public question of a Contextus web search started in the same session and checkout.

| When | Claude's task | Use |
| --- | --- | --- |
| Start of a discussion | Ambiguities in the request | `discussion-reader` |
| Before a design or diagnosis | Independent approach | `blind-design` |
| Plan review | Counterexample to the criteria | `wrong-solution` |
| Before implementation | Tests from the interface | `blind-tests` |
| Repeated failure | Second diagnosis | `second-diagnosis` |
| Work outside the plan's slices | File changes for review | `hands` |
| Bug hunt | Defects in the diff | `bug-hunt` |
| Public research | Sources to verify | `deep-dive` |
| AFK direction check | Blockers and next steps | `companion` |
| End of deep work | Avoidable costs | `look-back` |

For `hands`, Orchestra writes Claude's proposed contents only into a separate job folder. It accepts UTF-8 files with LF endings and a final newline. An update that ends with a blank line is refused. Orchestra returns a patch for the main agent to check, apply and test. Claude has no direct write access to your checkout. Orchestra refuses a Claude task that names a plan slice: only a `finisher` can complete one. The ordinary Codex review requirements still apply. A Claude answer cannot approve a change.

#### Codex workers

orchestra has the session rate a task `quick`, `standard` or `deep`, as in Claude Code. A change is `quick` when its approach is decided, it touches one file with one check, carries no risk and changes at most 150 lines; the session makes it itself. Beyond that the session may still edit lines it has read, and independent work goes to managed workers, each a separate Codex conversation that orchestra starts and follows through its tools `start`, `status`, `result`, `cancel` and `reconnect`. You can update the CLI during a session. Before sending work, orchestra verifies the parent session, the provider, the worker's permissions, read-only or a folder of its own with no network, and its web search: live for the `web-researcher`, off for every other worker. Orchestra denies `spawn_agents_on_csv`, `resume_agent` and every `spawn_agent` call except the MCP operator launch below.

| Worker | Returns |
| --- | --- |
| `reader`, `plan-reviewer`, `diff-reviewer`, `bug-hunter` | an answer from the sources or the diff it was given, read-only |
| `builder`, `finisher` | on macOS, commits made in a folder of their own; elsewhere, a proposed patch |
| `plan-writer` | a plan as a draft |
| `runner` | on macOS, the exit codes and first error lines of the commands it was given, run in a folder of its own |
| `mcp-operator` | the outcome and evidence of one task using the MCP tools of the session |
| `web-researcher` | an answer from Codex's web search, each claim with the URL of a page it opened, no project file and no shell |

A managed worker normally appears in Codex history under the title `orchestra:<role> <id8> · <model> · <effort> · <state>`. The title includes the first eight characters of the job id and the state running, done, failed or cancelled. Search for `orchestra:` to see the task, source text and answer. Deep dive threads are temporary.

**Global instructions.** When the Codex profile contains instructions in `AGENTS.md` or `AGENTS.override.md`, Orchestra requests a temporary thread without inherited instructions or tools for readers, reviewers and other jobs that need neither a shell nor web search. Check `$orchestra:agent-report` for the status and the parent session for the result. The thread has no title in Codex history. Builders and finishers return proposed patches. The parent runs any checks a runner would have performed. Web workers need a profile without global instructions. Clients that cannot confirm explicit isolation cannot run the temporary workers.

A blank file preserves ordinary worker behavior. Orchestra treats a link, an unreadable file or a file larger than 1 MiB as a possible source of instructions and uses the same precautions.

**Writing workers.** A `plan-writer`, and a `builder` or `finisher` that commits, gets ordo's rule of the commit subject with its brief. On macOS, in a session whose sandbox is `workspace-write` or `danger-full-access`, a `builder`, `finisher` or `runner` works in a folder that orchestra makes for its job under the session's runtime: a clone of the project at the commit the start names as `base`, or at `HEAD`, that shares the project's objects and has a Git folder and a temporary folder of its own. The worker writes only there, with no network, never in the project, its `.git` or another worker's folder, and it does not see the project's uncommitted changes. A `builder` or `finisher` commits there; orchestra fetches its commits into the project under a ref of its own, moving no branch, and the job's result names its `folder` and its `land` command, `git cherry-pick --no-commit` of those commits. The verdict is `COMMITTED` when the worker returned DONE, committed, changed only the paths it was given and left nothing uncommitted. The session lands the work with that command, runs its check, has it reviewed and makes the commits itself; for a slice, `$orchestra:status finish` takes that `finisher` job as the author. A `runner` runs the commands it was given there and names the commit it ran them on.

Each landing command writes the project's `.git`, which a `workspace-write` session may not write: it asks for your approval, and with approvals set to `never` it is refused and the session says so. A worker with a shell can read what your user can read, as Claude Code's builder can; orchestra's refusal to send private files covers only what orchestra sends. On any platform but macOS, under a `read-only` session, when a path the start names differs between the project and the base, or when orchestra cannot verify the folder and the worker's sandbox, a `builder` or `finisher` returns a proposal, which the session applies with `apply_patch`, or its questions, with a patch for the clear part as a preview that is not applied, and a `runner` fails with `Isolation unverified. Run the check in the parent with $orchestra:status run -- <command>`. A job that failed or was cancelled with commits or changed files in its folder keeps the folder, and its result names the folder's path and what it holds; `$orchestra:status` lists a job whose controller is gone with its folder. When Orchestra can verify a restart, it marks the interrupted job as failed and releases its place. If the sandbox hides the boot time, a pending job retains its reservation until recovery can verify the restart. A folder whose job left nothing is removed; one whose work was landed stays under the session's runtime.

The landing command checks the index and working tree against the base for each path the worker touched. If a path changed or moved, reconcile it before landing. The landing command refuses when the checkout is on another branch than the one the job started on: switch back, or set `onto` in the command to the branch you want, written as `refs/heads/<name>`. The check and the cherry-pick run as separate commands. Keep other writers off those paths during landing. A proposal that would delete or overwrite a whole file is refused when the job's files changed after the worker read them: read the change, then start the job again.

If checkout changes file contents, including line endings, orchestra falls back before the worker starts. A nonempty submodule directory counts as work left in the folder. Orchestra keeps it without judging its contents.

**MCP call lookup.** After the main agent calls an MCP tool in the session, Orchestra's `start` with `role` set to `mcp-operator` looks up the recorded outcome by tool name and call ID. The lookup uses no launch.

**MCP operator.** The native MCP operator takes one launch. Use this native Codex worker only in a session with a person present. With orchestra on, the main agent can call `spawn_agent` with `agent_type` set to `orchestra:mcp-operator` when neither Codex nor Claude Code has a run active for the project. A Claude Code run stays active past its deadline until it records an end. The absence of a run marker does not prove a person is present. Name the task and the actions you authorize in the brief. The original MCP approvals apply. The worker returns `BLOCKED` if a tool is missing. A return without an opening line of `DONE`, `PARTIAL`, `QUESTIONS` or `BLOCKED` goes back once for correction. A second invalid return fails the job.

If the spawn reply is missing or unreadable, find the reserved job ID with `$orchestra:status` and
call `reconnect` with that ID in the original session. Orchestra checks the parent transcript for
the spawn call and its child ID, then matches the child's saved or later return.

If the parent transcript shows that Codex refused the start, the next parent hook frees the job
but keeps the launch spent. Otherwise, without a matching reply and return, the job keeps its
launch and blocks checkpoint and release. Cancelling the job cannot establish that the child
stopped.

Installing orchestra writes `$CODEX_HOME/agents/orchestra_mcp-operator.toml` from `plugins/orchestra/agents/mcp-operator.md`. Removing orchestra takes out the generated definition. Both commands also take out a generated `yapus-mcp-operator.toml`, the definition's name in an earlier build. Both report and keep a definition whose contents differ.

**Launch limits.** When a runner cannot start in its folder, the main agent runs the check with `$orchestra:status run -- <command>` within 10 minutes. The command runs in the directory it is called from. Managed workers and the MCP operator share a limit of 60 launches per session unless you set another limit. If a managed worker fails to start, the session spends one launch unless Orchestra selected a checkpoint or an inherited task for that worker. With either selection, both the task and the session get the launch back. At most four workers run at a time. Two workers that would change the same file do not run together. The conversations of a deep dive count toward neither limit. `$orchestra:agent-limit 10`, `$orchestra:switch off` and `$orchestra:bug-hunt on --global` set what their names say, each typed as a message of its own.

**The review before a turn ends.** When a session that began on a clean tree has changed more than 150 lines, files not yet tracked among them, orchestra holds the end of the turn and asks for a `diff-reviewer` APPROVE, once for each content of the change; committing the content does not change it. While no APPROVE covers the change, each later turn ends with a line that says so and names the places of a REWORK, and asks for nothing. After a REWORK the repaired content is asked for again whatever its size, until an APPROVE. A change that lies wholly under `.yapus/plans/` is exempt, and the commits of finished slices are not counted while no other commit came before them. Nor are the commits that a fast-forward brought from a remote, unless the session made them in this checkout; work that a linked worktree sent through the remote is therefore not counted. Commits from a remote do count once they lie after a commit of the session or come in with a merge made here, and every commit since the start counts while one the session made here is gone from the branch, as after a squash merge. A new file that cannot be read within 1 MiB, or within 4 MiB for all new files, counts as a large change and is named. A session that began on a tree with changes is left out, and says so once. With the bug hunt on, a change of more than 333 lines since the session began, finished slices among them, also needs two `bug-hunter` reviews; tests, Markdown, JSON, lock files and what lies under `.yapus/` are not counted. Whether these find what Claude Code's `/code-review` finds was not measured.

If a review shows no author because several plans have committed finishers for the same slice ID, repeat the review with the plan path and slice ID.

For an active AFK run, `start` with role `diff-reviewer` accepts `finishItem: "F1"`. The worker reads F1's prepared diff and uses F1's text in place of the supplied `criteria`. A `finishItem` review refuses a binary file, a diff over 128 KiB or a private path listed below. Its verdict applies only to that item and leaves checkout reviews unchanged.

A checkout review reads the diff with 32 lines around each change, and with three when that passes 128 KiB. No checkout review runs on an empty diff, a binary file, a path that is not UTF-8, a file not yet tracked, an unmerged path, a path Git was told to skip or to assume unchanged, a submodule that is dirty, linked, without a commit or staged in part, a diff still past 128 KiB, or a change that holds a private path: `.env`, `.env.<name>`, `.envrc`, `*.pem`, `*.key` and what yapus keeps under `.yapus/sessions/`, `.yapus/memory/` and `.yapus/afk/`. The refusal says why, but for a binary diff, an incomplete one and one still too large, which share the line `Cannot review an incomplete or binary diff`; a change with no review stays unapproved.

**With the switch off**, orchestra starts no worker and holds no turn, and memento stops recording prompts, listing the memory and looking for a handoff. The check of `gh` commands, the one Claude Code has, runs either way. A worker that still runs can be asked for its status and its result and cancelled, from the session that started it.
<!-- #endregion section -->
