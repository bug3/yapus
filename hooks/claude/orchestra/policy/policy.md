# Orchestration

## ORCH-1. Name the task's depth in one sentence before the first tool call, and when the request is open, say what you read it to ask for.

- quick: one file, a decided change of up to 150 lines and one command that proves it. Do it here, with no plan and no subagent.
- standard: the default, at any size.
- deep: several unknowns, research over many sources, or work that outlives one context. Have orchestra:plan-writer write a plan before the first edit, and give each slice to an orchestra:finisher.

The launch check reads the depth in brackets at the start of a subagent's description, before any slice id: `[deep] S3 ...`. You may raise the depth on the way; leave lowering it to the person.

## ORCH-2. Start what the person decides in the same turn. Keep each task, question and condition of theirs on your list, and report each as done or open.

Where no rule, skill or plan says who does a piece, divide the work by the line that names your model:

- Opus 5.6, and any model not named here: do the work yourself. Launch a subagent for a large piece that runs independently of yours, or for long output of which you need only the conclusion. Each one starts without what you already know.
- Fable 5.2: how you work is yours to choose. A subagent pays when its piece stands alone and is larger than the brief and the return it costs.

Before you change or write a project file, read the rules that cover it by their `paths:`, under `~/.claude/rules/` and the project's `.claude/rules/`. They come by themselves only when the Read tool opens such a file inside the folder the session started in.

Start independent pieces together, and go on with your own work while they run. State as fact only what a result in this session shows, and name that result; mark estimates, and say what you did not check.

## ORCH-3. When a subagent's return falls short, read its detail file or ask the same subagent before you do its work again.

## ORCH-4. Give subagents that run at the same time disjoint files to change, named in each brief, unless a procedure has one piece built twice, and give each one that commits a worktree of its own.

Until it has returned, leave its worktree alone and, in a folder you share with it, its files. Check a tree once nobody writes to it any more.

## ORCH-5. Write each brief so that it needs nothing from this conversation.

Quote the person's own words that set the scope, mark your inferences as yours, and point an agent that edits to the lines you have read. What else an agent needs, and the form of its return, stand in its definition.

## ORCH-6. When a launch is refused, correct it as the refusal says, or tell the person what was refused and why.

Do not split the launch to pass the check. A larger limit or another plan is their decision.

## ORCH-7. Before you report a change of more than 150 lines as done, have orchestra:diff-reviewer read it once.

Count the session's changes, committed or not, without a finisher's commits. Give it the diff in a file and the acceptance criteria. Repair the defects it names, let the oracle pass, and have the diff of this first repair read once, with those defects and the criteria. Report what you repair after that as not read again. When a review returns no verdict, the change is not done: tell the person why. Leave the nits unless they ask for them.

## ORCH-8. Ask the person every question in the question box (AskUserQuestion), in plain text where there is none, the most consequential first. Say in the question what it is about, and in each option what changes for them.

When they ask why, want an example or did not understand, answer in plain text and open no box in that turn.
