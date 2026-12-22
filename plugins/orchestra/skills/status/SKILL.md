---
name: status
description: Show the orchestra mode, bug hunt switch and launch limit in force, the launches of this session and the tool calls its background subagents wait on
allowed-tools: Bash(bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/status:*)
---

!`bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/status "${CLAUDE_PLUGIN_DATA}" "${CLAUDE_SESSION_ID}"`

When the person asked for this, show them the output above as it is and add nothing. When you ran it for a step of your own, take from the output what the step needs and go on.
