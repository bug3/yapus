---
name: dive-report
description: Report the workflow agents, tokens, time, models and tools of one workflow run per stage, and its web fetches per host
argument-hint: <run directory>
allowed-tools: Bash(bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/contextus/dive:*)
---

!`bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/contextus/dive $ARGUMENTS`

Show the report above to the person as it is; add nothing.
