---
name: machine
description: Install the yapus standards into ~/.claude and the git hooks into ~/.yapus once for this machine
allowed-tools: Bash(bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" ordo/machine:*)
---

!`bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" ordo/machine "${CLAUDE_PLUGIN_ROOT}" machine`

Show the output above to the person as it is; add nothing.
