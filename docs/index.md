---
layout: home

hero:
  name: yapus
  text: Standards and orchestration for coding with an AI agent
  tagline: If an AI writes the code, what keeps it sound?
  actions:
    - theme: brand
      text: Quick Start
      link: /quick-start
    - theme: alt
      text: Standards
      link: /standards/PRINCIPLES
---

- **delegator** is the orchestrator: a fixed roster of subagents, a limit on launches and a cap on what returns to the session
- **ordo** installs the standards and the git hooks once per machine, and adds lint, CI and commit checks to a repository with one command

## Features

- **Quality held by checks.** Standards are written files; a rule a program can check is held by a hook or a test, and a pass-or-fail command, not a sentence, decides that a change is done.
- **Independent review.** A plan and a finished diff are judged by a subagent that never saw the conversation that produced them.
- **Context management.** The session holds what a decision needs; subagents do the reading, running and judging and the edits of lines the main agent has not read, each return is capped, and a standard other than the principles loads only when a file of its kind is touched.
- **Parallel work.** Independent tasks launch together in the background, each subagent on its own files, while the main agent goes on with the work independent of them.
- **Work sized to the task.** A small change runs with no plan; a large one gets a written plan, built in parts that run side by side where their files are disjoint.
- **Survives compaction.** The prompts the person typed are logged and given back to the session after a compaction, with the paths of the newest plans.
- **Cost control.** Each subagent runs on the model its definition names, a smaller one for running commands, reading and web research than for editing, and a session has a launch budget.
