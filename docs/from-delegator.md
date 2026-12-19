---
title: Moving from delegator
description: How to move from delegator to orchestra, memento, contextus and autonomia, where each command went and what does not carry over
---

## Moving from delegator

The work **delegator** did is now divided among four plugins: **orchestra** for the plan, the subagents and the reviews, **memento** for the prompt log, the memory and the decision record, **contextus** for the discussion and the research before a plan, and **autonomia** for the unattended run. **ordo** stays as it was. The commands kept their names, with one change: `consolidate-memory` is now `organize`.

### Steps

Run in a terminal, then start a new Claude Code session:

```bash
claude plugin marketplace update yapus
claude plugin uninstall delegator@yapus
claude plugin install orchestra@yapus
claude plugin install memento@yapus
claude plugin install contextus@yapus
claude plugin install autonomia@yapus
```

Then rewrite what you wrote with the old prefix:

- an allow rule such as `Skill(delegator:status)` in the settings, with the plugin the table below names, such as `Skill(orchestra:status)`;
- a memory rule whose `event` is `launch delegator:<agent>`, as `launch orchestra:<agent>`;
- an agent type `delegator:<agent>` in your own instructions, as `orchestra:<agent>`.

### Where Each Command Went

| Before | Now |
| --- | --- |
| `/delegator:switch` | `/orchestra:switch` |
| `/delegator:status` | `/orchestra:status` |
| `/delegator:agent-limit` | `/orchestra:agent-limit` |
| `/delegator:bug-hunt` | `/orchestra:bug-hunt` |
| `/delegator:agent-report` | `/orchestra:agent-report` |
| `/delegator:write-plan` | `/orchestra:write-plan` |
| `/delegator:upgrade` | `/memento:upgrade` |
| `/delegator:consolidate-memory` | `/memento:organize` |
| `/delegator:discussion` | `/contextus:discussion` |
| `/delegator:deep-dive` | `/contextus:deep-dive` |
| `/delegator:dive-report` | `/contextus:dive-report` |
| `/afk` or `/delegator:afk` | `/afk` or `/autonomia:afk` |
| `delegator:<agent>` | `orchestra:<agent>` |

### What Does Not Carry Over

The four plugins keep what they share in a new directory, the [shared state directory](/orchestra#shared-state), and read nothing of delegator's data directory. So these start anew:

- the settings: the mode, the launch budget and the bug hunt switch, each set with `--global` or for a session, which you set again;
- the agent record `agents.jsonl`, which `/orchestra:agent-report` reads;
- `/afk undo` of a run delegator started: autonomia does not reach it;
- an answer by number, `<n> ok` or `<n> -> <choice>`, to the report of a run delegator started: the list of `/afk` runs starts anew, so the number binds to no decision of that run, and a correction is written without it.

A project's `.yapus/memory` and plans stay where they were. The decision record in `~/.claude/.yapus/decisions/`, the person's rules in `~/.claude/.yapus/memory/rules/`, the prompt log and the run directories stay there too and are not read, as the [note on 2.0.0](/quick-start#update-to-2-0-0) says.

### Limits

- Whether a bare `/afk` reaches autonomia is not measured yet, in a marketplace install or by `--plugin-dir`: the checks of the move ran `/autonomia:afk`. When it does not, `/autonomia:afk` is the same command.
