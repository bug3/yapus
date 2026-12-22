---
name: organize
description: Create .yapus/memory in this project and sort its auto memory into it; show the steps and make them after the person's ok
allowed-tools: Bash(bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/memento/memory/consolidate:*)
disable-model-invocation: true
---

!`bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/memento/memory/consolidate "${CLAUDE_PROJECT_DIR}"`

Show the person the output above as it is, up to the line `Guide for the model, not for the person:`. What follows that line is for you: follow it and do not show it. When it leaves nothing to do, tell the person so in a sentence.

The command is `bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/memento/memory/consolidate "${CLAUDE_PROJECT_DIR}"`. Run it again to list the steps of a moves file you wrote, and show the person that list as it is. When a step has no reason, add its `why` to the moves file and list again before you ask for the ok. With the word apply after the project directory it makes the listed steps, only after the person's ok to that list.
