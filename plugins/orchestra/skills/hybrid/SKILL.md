---
name: hybrid
description: Turn the hybrid mode, Codex agents beside the Claude agents, on or off for this session, or for every session with --global; with no word, show it
allowed-tools: Bash(bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/hybrid/switch:*)
disable-model-invocation: true
---

!`bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/hybrid/switch "${CLAUDE_PLUGIN_DATA}" "${CLAUDE_SESSION_ID}" $ARGUMENTS`

Show the lines above up to the first empty line to the person as they are, and follow the rest from now on.
