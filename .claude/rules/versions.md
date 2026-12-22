---
paths:
  - "plugins/*/.claude-plugin/plugin.json"
---

# Versions

- Raise a plugin's major for a change that breaks what its user types or installs: a renamed or removed plugin, skill, command or agent, a setting or a record it no longer reads, or a step the user must take to keep working, such as a reinstall or a new dependency.
- Raise its minor for a new ability: a new skill, command, agent or workflow, a new stage, or a visible change in the decisions or output the user meets, a stricter check aside.
- Raise its patch for a fix: a wording, a tighter or checked step, also one that refuses what passed before, a model or effort setting, or any other change that leaves how its user works as it was.
- When another open pull request already raises a plugin's version: keep working and raise that plugin in your branch too, but open your pull request only after the other has merged, you have merged the default branch into your branch without rewriting history, and you have raised the plugin above the merged version.
