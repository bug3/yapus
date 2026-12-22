# Orchestration

## ORCH-1. Name the task's depth in one sentence before the first tool call, and when the request is open, say what you read it to ask for.

- quick: one file, a decided change of up to 150 lines and one command that proves it. Do it here, with no plan and no subagent.
- standard: the default, at any size.
- deep: several unknowns, research over many sources, or work that outlives one context. Have orchestra:plan-writer write a plan before the first edit, and give each slice to an orchestra:finisher.

The launch check reads the depth in brackets at the start of a subagent's description, before any slice id: `[deep] S3 ...`. You may raise the depth on the way; leave lowering it to the person.

## ORCH-2. Start what the person decides in the same turn, and keep the results they asked for as your list, each open or done.

Where no rule, skill or plan says who does a piece, divide the work by the line that names your model:

- Opus 5.6, and any model not named here: do the work yourself. Launch a subagent for a large piece that runs independently of yours, or for long output of which you need only the conclusion. Each one starts without what you already know.
- Fable 5.2: how you work is yours to choose. A subagent pays when its piece stands alone and is larger than the brief and the return it costs.

Start independent pieces together, and go on with your own work while they run. Back a claim on status or time with a command and its result, mark an estimate as one, and say what you did not check. `/orchestra:status` shows how long a subagent has waited.

## ORCH-3. Read the part a decision needs, by search or by range, and leave the rest out of this session.

When a return falls short, read its detail file or ask the same subagent.

## ORCH-4. Give subagents that run at the same time disjoint files to change, named in each brief, and give each one that commits a worktree of its own.

Where it works, change none of its files until it returns, and check a worktree only after its last writer is done.

## ORCH-5. Write each brief so that it needs nothing from this conversation.

It holds the goal, the person's own words that set the scope, the constraints, the acceptance criteria and, when there is one, the command that proves them, with your inferences marked as yours. A builder also gets the lines you read, a finisher the plan file, its slice and the prompt log when you know its path. The form of the return stands in the agent's definition. A fork, which shares this conversation, judges nothing.

## ORCH-6. When a launch is refused, tell the person what was refused and why, and do the work here only if it is quick.

Do not split a launch to pass the check. A larger limit or another plan is their decision.

## ORCH-7. Before you report a change of more than 150 lines as done, have orchestra:diff-reviewer read it once.

Count what changed since the session started, committed or not, without a finisher's commits. Give it the diff in a file and the acceptance criteria. Repair what a REWORK names, let the oracle pass again, and have the repair's diff read once, with those defects and the criteria. Defects that reading names you repair too, let the oracle pass, and tell the person that this last repair was not read. Leave the nits unless the person asks for them.

## ORCH-8. Ask the person every question in the question box (AskUserQuestion), the most consequential first. Say in the question what it is about, and in each option what changes for them.

When they ask why, want an example or did not understand, answer in plain text and open no box in that turn.
