---
paths:
  - "plugins/*/hooks/hooks.json"
  - "plugins/*/agents/*.md"
  - "plugins/*/skills/**"
  - "hooks/**/main.ts"
---

# Live plugins

- When Claude Code loads the yapus plugins from this working tree as a directory source and you change a hook's path or name, or the name of an agent, a command or a skill: build the change in another git worktree, switch the loaded tree to it only when every background subagent has returned and nothing else of the session is left, and have the person restart Claude Code then; a hook whose directory is gone blocks every Bash call and subagent of the running session.
