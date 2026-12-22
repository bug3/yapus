---
name: bug-hunt
description: Turn the bug hunt, two Opus agents that run /code-review on a large change, or one of them and Codex in the hybrid mode, on or off for this session, or for every session with --global
allowed-tools: Bash(bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/hunt/switch:*)
disable-model-invocation: true
---

!`bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/hunt/switch "${CLAUDE_PLUGIN_DATA}" "${CLAUDE_SESSION_ID}" "${CLAUDE_PROJECT_DIR}" $ARGUMENTS`

Show the first line above to the person as it is, and follow the rest of the output from now on.
