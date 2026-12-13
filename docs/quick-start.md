---
title: Quick Start
---

## Quick Start

### 1. Install the Plugins

Install each plugin once from the yapus marketplace.

```bash
claude plugin install ordo --marketplace bug3/yapus
claude plugin install orchestra --marketplace bug3/yapus
claude plugin install memento --marketplace bug3/yapus
claude plugin install contextus --marketplace bug3/yapus
claude plugin install autonomia --marketplace bug3/yapus
```

A machine with the earlier single plugin installed follows [the steps of the move](/from-delegator) instead.

In the default permission mode, Claude Code asks the person before the main agent runs a yapus skill that runs a program, such as `/orchestra:status`; the same command typed by the person runs without the question, and an allow rule such as `Skill(orchestra:status)` in the settings lifts it for that skill.

### 2. Set Up the Machine

Run once in a Claude Code session: it puts the yapus standards and git hooks into `~/.claude` and points the global `core.hooksPath` at those hooks.

```text
/ordo:machine
```

### 3. Set Up a Repository

Run in a session opened at the root of a git repository; add `go` for a Go repository.

```text
/ordo:repo
```

From the next session on, the orchestration rules open every session, and orchestra checks each subagent launch before it starts.

In every repository on the machine, git refuses a commit whose subject is not `type(scope): verb ...`.

At the start of a session in a set-up repository, ordo lists the repository's commit scopes.
