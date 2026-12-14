---
title: Quick Start
description: What yapus requires, how to install it in a session, in the desktop app or VS Code or through your own agent, and how to set up the machine and a repository
---

## Quick Start

### Requirements

Requires Node 24 or newer, bash 3.2 or newer, git 2.42 or newer and Claude Code 2.1.295 or newer.

Install what is missing from its vendor: [Node](https://nodejs.org/en/download), [git](https://git-scm.com/install), [Claude Code](https://code.claude.com/docs/en/setup).

A session started with yapus installed and no Node still opens, and shows lines that end `yapus run.sh: node not found; install Node 24 or newer`.

### 1. Install the Plugins

Install each plugin once from the yapus marketplace.

```bash
claude plugin install ordo --marketplace bug3/yapus
claude plugin install memento --marketplace bug3/yapus
claude plugin install orchestra --marketplace bug3/yapus
claude plugin install contextus --marketplace bug3/yapus
claude plugin install autonomia --marketplace bug3/yapus
```

Typed in a Claude Code session, a `/plugin install` line installs in that session: when Claude Code asks, add the yapus marketplace and install for you (user scope). When the install's summary ends `Plugin is now active.`, the commands work with no new session: type `/orchestra:` to list orchestra's.

Run in a terminal, a `claude plugin install` line asks nothing, and the plugins load in the next Claude Code session, or in an open one after `/reload-plugins`.

A machine with the earlier single plugin installed follows [the steps of the move](/from-delegator) instead.

In the default permission mode, Claude Code asks the person before the main agent runs a yapus skill that runs a program, such as `/orchestra:status`; the same command typed by the person runs without the question, and an allow rule such as `Skill(orchestra:status)` in the settings lifts it for that skill.

#### In the Desktop App or VS Code

By Claude Code's own steps, both install plugins without a terminal, from the marketplace `bug3/yapus`: add it, then install `yapus`.

- In the desktop app, the plugin browser is under the + button, Add plugins.
- In VS Code, type `/plugins` in the Claude Code panel: the Marketplaces tab adds `bug3/yapus`, and the Plugins tab installs `yapus`.

A plugin installed for you (user scope) in one of the terminal, the desktop app and VS Code is there in the other two on the same computer.

#### Through Your Own Agent

Give your agent the address [https://yapus.dev/llms.txt](https://yapus.dev/llms.txt) and ask it to install yapus. The file asks the agent to check the requirements first and tell you what is missing, to show you a command and wait for your yes before it installs a missing requirement, and to install nothing that needs a password.

The agent installs with `claude plugin install`, so the plugins load in your next Claude Code session, or in an open one after `/reload-plugins`.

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
