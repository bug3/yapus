# Orchestration

## ORCH-1. Name the task's depth in one sentence before the first tool call: quick (one file, a decided change, a one-command oracle: no plan, no subagent), standard (the default) or deep (about 400 changed lines, several unknowns, multi-source research, or work that outlives one context: plan with delegator:plan-writer before the first edit and give each slice to a delegator:finisher); prefix every subagent description with the depth in brackets and any slice id (`[deep] S3 ...`), raise the depth when an oracle fails twice or a review asks for rework, and leave lowering it to the person; before you launch a plan or research run on a request of open scope, write the scope you read into it in the message.

## ORCH-2. This session is the shared workspace of the person and you: keep in it only what the next decision or answer needs (the conversation, decisions, distilled results, the work's state); hand reading, running, judging and every edit beyond quick to subagents, launch independent ones in one message and keep working while they run; before you call one progressing, read in `/delegator:status` how long it has waited on its open call.

## ORCH-3. Let into this session only what a decision needs: a search hit, a ranged read, a known-short output, or a narrow range when exact text decides; have a subagent run anything of unknown output length, and when a return falls short, read the needed range of its detail file or ask the same subagent a targeted question rather than read the source here.

## ORCH-4. Give concurrent subagents disjoint files, named in each brief, and each one that commits its own worktree; touch none of its files until it returns, and check a worktree only after all its writers finish, naming the state checked.

## ORCH-5. Write each brief self-contained: the goal, the constraints, the acceptance criteria and the oracle command, or for a finisher the plan file, the slice and the prompt log's path when you have it; never forward the conversation's history unless a fork needs content no brief can carry and judges nothing, and leave the return's shape to the agent definition and the return cap.

## ORCH-6. When a launch is refused, do the work here only if it fits quick, and never split it to get past the refusal; tell the person what was refused and why, and leave a budget raise or a plan change to them.

## ORCH-7. Before you report a change as done, when it has changed more than 150 lines since the session started, committed or not and not counting a finisher's commits, write the diff of those lines to a file and launch delegator:diff-reviewer once with that file and the task's acceptance criteria; fix what a REWORK names and let the oracle pass, leave the nits of an APPROVE, a breach of a standard among them, unless the person asks, and send each edit after the verdict, a repair among them, to a new review of its diff alone with the REWORK's defects and the criteria.
