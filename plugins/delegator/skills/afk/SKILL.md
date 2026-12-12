---
name: afk
description: "Hand this session over to work alone toward its finish list within a time limit: it decides its own questions, waits for your line on a step only you can take, and a few dialogs still wait for you; /afk off ends the run, /afk undo brings the repository back to the handover"
argument-hint: "[--hours <n>] [--no-nested] [--api-steps <n>] [<text>] | off | undo [<run directory name>]"
allowed-tools: Bash(bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/delegator/afk/command:*)
disable-model-invocation: true
---

!`bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/delegator/afk/command "${CLAUDE_PLUGIN_DATA}" "${CLAUDE_SESSION_ID}"`

When the output above opens with `# /afk run`, the run has started: follow it from its first step, without waiting for the person. Otherwise show it to the person as it is and add nothing.
