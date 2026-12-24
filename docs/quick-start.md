---
title: Quick Start
description: What yapus requires, how to install it in a session, in the desktop app or VS Code or through your own agent, and how to set up the machine and a repository
---

## Quick Start

For the Codex CLI: [Codex](/codex).

### Requirements

<!--@include: ../README.md#requirements-->

Install what is missing from its vendor: [Node](https://nodejs.org/en/download), [git](https://git-scm.com/install), [Claude Code](https://code.claude.com/docs/en/setup).

A session started with yapus installed and no Node still opens, and shows lines that end `yapus run.sh: node not found; install Node 24 or newer`.

### 1. Install the Plugins

Install `yapus` once from the yapus marketplace: it brings the five plugins, ordo, memento, orchestra, contextus and autonomia.

<!--@include: ../README.md#install-->

Typed in a Claude Code session, the line installs in that session: when Claude Code asks, add the yapus marketplace and install for you (user scope). The install's summary names the five as dependencies of `yapus`; when it ends `Plugin is now active.`, the commands work with no new session: type `/orchestra:` to list orchestra's.

Run in a terminal, the line starts `claude plugin` where it starts `/plugin` above; in that form it asks nothing, and the plugins load in the next Claude Code session, or in an open one after `/reload-plugins`.

To install one plugin alone, write its name in place of `yapus`; the plugins it depends on come with it.

A machine with the earlier single plugin installed follows [the steps of the move](/from-delegator) instead.

In the default permission mode, Claude Code asks the person before the main agent runs a yapus skill that runs a program, such as `/orchestra:status`; the same command typed by the person runs without the question, and an allow rule such as `Skill(orchestra:status)` in the settings lifts it for that skill.

#### Update to 2.0.0

<!-- #region update -->
Version 2.0.0 keeps its records in new places and reads none of the earlier ones, which stay where they are as a backup. Settings return to their defaults; set them again. Update while no `/afk` run is open: a run started before the update is not seen. Then run ordo's install again, `/ordo:machine` in Claude Code or `$ordo:machine` in Codex. Over an install Claude Code made, first remove the earlier rules folder `~/.claude/rules/yapus/ordo` and unset the earlier hooks setting with `git config --global --unset core.hooksPath`; over one Codex made, run `/ordo:upgrade` or `$ordo:upgrade` instead. In Codex, remove the earlier `yapus` marketplace registration with `codex plugin marketplace remove yapus` and install again.
<!-- #endregion update -->

#### In the Desktop App or VS Code

By Claude Code's own steps, both install plugins without a terminal, from the marketplace `bug3/yapus`: add it, then install `yapus`.

- In the desktop app, the plugin browser is under the + button, Add plugins.
- In VS Code, type `/plugins` in the Claude Code panel: the Marketplaces tab adds `bug3/yapus`, and the Plugins tab installs `yapus`.

A plugin installed for you (user scope) in one of the terminal, the desktop app and VS Code is there in the other two on the same computer.

These steps are Claude Code's documented ones and have not been tried with yapus. Two open reports to Claude Code say that the desktop app may not install a plugin's dependencies, and may not make the tools of plugins from a marketplace the person added available. When the five do not appear after installing `yapus` there, install each of ordo, memento, orchestra, contextus and autonomia by its name from the same marketplace.

#### Through Your Own Agent

Tell your agent: "Follow https://yapus.dev/llms.txt to install yapus." The file asks the agent to judge first whether its shell runs on your own computer with your Claude Code configuration, then to check the requirements and tell you what is missing, to show you a command and wait for your yes before it installs a missing requirement, and to install nothing that needs a password.

When the agent installs with `claude plugin install` from its own shell, the plugins load in your next Claude Code session, or in an open one after `/reload-plugins`. When its shell is not on your own computer with your Claude Code configuration, such as in a cloud session or a container, when `claude` is missing from its shell and you run Claude Code elsewhere, or when that install fails, the agent gives you the line above to type in a Claude Code session instead.

### 2. Set Up the Machine

Run once in a Claude Code session: it puts the yapus standards into `~/.claude` and the git hooks into `~/.yapus/ordo` and points the global `core.hooksPath` at those hooks.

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

At the start of a session, ordo gives the agent the rule of the commit subject with the types, the verbs and the repository's scopes, so that its first commit can pass.
