---
name: status
description: Show the orchestra mode, bug hunt switch, hybrid mode when on and launch limit in force, the launches of this session and the tool calls its background subagents wait on
allowed-tools: Bash(bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/status:*)
---

!`bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/status "${CLAUDE_PLUGIN_DATA}" "${CLAUDE_SESSION_ID}"`

Show the output above to the person as it is; add nothing.
