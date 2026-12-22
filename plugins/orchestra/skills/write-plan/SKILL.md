---
name: write-plan
description: Have the plan of deep work written before its first edit, reviewed, decided with the person and built slice by slice. Use when ORCH-1 rates a task deep or the person asks for a plan.
allowed-tools: Bash(bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/hybrid/lines:*)
---

Have the plan of deep work written, reviewed once, decided with the person and built slice by slice. When the plan-writer returns a master plan, or the work is one of its sub-plans, read `${CLAUDE_SKILL_DIR}/master-plan.md` too.

## Write

- Launch `orchestra:plan-writer` with the topic, the sources and the questions the plan must settle. It writes `.yapus/plans/<YYYY-MM>/<topic>/plan.md` in the project's root; name that absolute path in every brief that rests on the plan.
- When the topic's directory holds `agreement.md`, name its absolute path to the plan-writer as the first source. What it decides, or defers to a rule or to you, is no question for the person; ask what it defers to them when its moment comes.
- Brief the plan-writer, and have it fold in a review's defects, by its own rules: one intent for each commit, not for each slice, and no need of the slice of approved text, README and versions on a slice whose code its criteria do not run and with which it shares no file, since its last id lands it last.
- The work has one name: its branch carries the topic, and its worktrees, commands and texts carry the same one. When the name changes, rename each of them in the same change.

## Review once

- When the plan-writer first returns the plan, launch in one message, before the first edit, `orchestra:plan-reviewer` on the plan file, its acceptance criteria and the person's exact words that set the scope, when the plan touches more than one module or a public interface; and the subagents that measure the facts it returned as unmeasured and run the probes and readings the plan names, the short ones together in one subagent, each working outside the repository.
- While they run, read the plan against what the person said in the session. A point it misses or contradicts is a defect like the reviewer's; ask the person each one that is theirs to decide.
- After the review, or at once when the plan needs none, ask the person the open decisions in one batch, and send the plan-writer the defects, the measurements and the answers in one message to fold in.
- Once they are folded in, start building. A second round is for a blocker the fold left open: name the blocker and the slices it stops, and hold only those.

## Ask

- The person decides on architecture, authentication, data migration, the shape of a public interface, a dependency or a technology, whatever the project's instructions or `agreement.md` leave to them, and each name they will type or see that the work adds and `agreement.md` does not settle. Give each decision a question of its own with its context inside, and each name one with alternatives, before the first finisher starts.
- Take every other open decision as the plan recommends, and record it in Decisions as taken by you and open to their override. Record theirs as they make them.
- Ask a decision that a slice's return leaves for the person in the turn that return arrives, while the other slices run. Its answer becomes a new slice that needs each slice that changes one of its files, and holds no other slice.

## Build

- Give each finisher one slice, with the prompt log's path when you know it. Launch at once every slice whose needed slices have landed and whose files neither a running slice nor another one you launch changes, each in a worktree and a branch of its own from the tested tip of the landing branch, both named in its brief.
- Start each long step in the background once what it comes after is done, and in the same message every work its row names beside it. End your turn only when nothing independent is left to start, and do not wait for a long step in a foreground script.
- When you send a finisher back after its return, ask for new commits on top of its own or for a new branch from a named commit, since a reset or an amend loses what others built on. Name each file the request adds to its slice, and land the slice after its last return.
- Update Status each time a slice returns.

## Land

- Land the finishers' commits on one branch in the plan's order, when a later slice needs them and at the end, by a cherry-pick loop that stops at the first conflict, and run the oracle on the landed tip. A slice that returns DONE with no change, or with changes in the plan's directory alone, has landed when it returns.
- When every slice has returned, land all commits but the version commit, and start in one message every review of the whole change that applies: `orchestra:diff-reviewer` on the whole diff, with the path of the worktree it landed in, when the plan holds five or more slices or slices that share state or a code path, and each other review that the person's, the project's or the session's instructions name.
- Land the version commit after the commits that repair their findings, and run on the repaired tip each measurement the plan names for the whole.

!`bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/hybrid/lines "${CLAUDE_PLUGIN_DATA}" "${CLAUDE_SESSION_ID}" write-plan`
