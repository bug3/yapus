<!-- #region row -->
| **orchestra** | the size class of a task, managed workers that read, review, research the web and propose a change, the plan of deep work, the review before a turn ends | Codex's own subagent tools while orchestra is on |
<!-- #endregion row -->

<!-- #region section -->
orchestra has the session rate a task `quick`, `standard` or `deep`, as in Claude Code. A change is `quick` when its approach is decided, it touches one file with one check, carries no risk and changes at most 150 lines; the session makes it itself. Beyond that the session may still edit lines it has read, and independent work goes to managed workers, each a separate Codex conversation that orchestra starts and follows through its tools `start`, `status`, `result`, `cancel` and `reconnect`. You can update the CLI during a session. Before sending work, orchestra verifies the parent session, the provider, the absence of a service tier, the worker's read-only permissions and its web search: live for the `web-researcher`, off for every other worker. While orchestra is on, Codex's own `spawn_agent`, `spawn_agents_on_csv` and `resume_agent` are denied.

| Worker | Returns |
| --- | --- |
| `reader`, `plan-reviewer`, `diff-reviewer`, `bug-hunter` | an answer from the sources or the diff it was given, read-only |
| `builder`, `finisher` | a patch as a proposal |
| `plan-writer` | a plan as a draft |
| `runner`, `mcp-operator` | no worker |
| `web-researcher` | an answer from Codex's web search, each claim with the URL of a page it opened, no project file and no shell |

Each worker's conversation stays in Codex's history under the title `Yapus <role> <id8> · <model> · <effort> · <state>`, `<id8>` the first eight characters of its job id and `<state>` one of running, done, failed and cancelled, so `Yapus` finds them in Codex's thread list. It keeps the task, the source text sent to the worker and its answer; the conversations of a deep dive are not kept.

The session applies a proposal itself with `apply_patch`, and does the work of a `runner` or an `mcp-operator` itself: a check runs as `$orchestra:status run -- <command>`, within 10 minutes. A session may start 60 workers unless you set another limit, a start that failed counting too, at most four at a time, and two that would change the same file do not run together; the conversations of a deep dive are counted in neither limit. `$orchestra:agent-limit 10`, `$orchestra:switch off` and `$orchestra:bug-hunt on --global` set what their names say, each typed as a message of its own.

**The review before a turn ends.** When a session that began on a clean tree has changed more than 150 lines, files not yet tracked among them, orchestra holds the end of the turn once and asks for a `diff-reviewer` APPROVE of the tree as it stands; a change that lies wholly under `.yapus/plans/` is exempt, and the commits of finished slices are not counted while no other commit came before them. A new file that cannot be read within 1 MiB, or within 4 MiB for all new files, counts as a large change and is named. A session that began on a tree with changes is left out, and says so once. With the bug hunt on, a change of more than 333 lines since the session began, finished slices among them, also needs two `bug-hunter` reviews; tests, Markdown, JSON, lock files and what lies under `.yapus/` are not counted. Whether these find what Claude Code's `/code-review` finds was not measured.

A review reads the diff with 32 lines around each change, and with three when that passes 128 KiB. No review runs on an empty diff, a binary file, a path that is not UTF-8, a file not yet tracked, an unmerged path, a path Git was told to skip or to assume unchanged, a submodule that is dirty, linked, without a commit or staged in part, a diff still past 128 KiB, or a change that holds a private path: `.env`, `.env.<name>`, `.envrc`, `*.pem`, `*.key` and what yapus keeps under `.yapus/sessions/`, `.yapus/memory/` and `.yapus/afk/`. The refusal says why, but for a binary diff, an incomplete one and one still too large, which share the line `Cannot review an incomplete or binary diff`; a change with no review stays unapproved.

**With the switch off**, orchestra starts no worker and holds no turn, and memento stops recording prompts, listing the memory and looking for a handoff. The check of `gh` commands, the one Claude Code has, runs either way. A worker that still runs can be asked for its status and its result and cancelled, from the session that started it.
<!-- #endregion section -->
