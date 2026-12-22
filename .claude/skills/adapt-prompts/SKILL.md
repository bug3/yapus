---
name: adapt-prompts
description: Find out how prompts for a new model are written, repair the texts of yapus that reach it, keep what was learned and open one pull request; typed without a model, it finds the one its notes do not cover
argument-hint: "[model]"
disable-model-invocation: true
---

Repair the texts of yapus that reach one model, by how prompts for that model are written. The person typed: `$ARGUMENTS`

A run is standard work, and these steps stand in place of a plan and an agreement. The typed command is the person's word for the push and the pull request. The merge is theirs. Once the model is settled, ask nothing: what they have to decide goes into the pull request.

## 1. Settle the model

Until this step is done, change nothing and look nothing up but model names.

- The models yapus runs: for each name that stands behind `model:` in the front matter of `plugins/orchestra/agents/*.md`, launch one agent that has it, today `orchestra:diff-reviewer`, `orchestra:reader` and `orchestra:runner`. Set no model, and have it return the exact model id it was told, run nothing and read nothing. Add your own id, the models ORCH-2 names, and the ids in `hooks/codex/orchestra/roles/default-models.json` and `hooks/claude/orchestra/codex/brief/parse-brief.ts`.
- The models covered: the second-level headings of `${CLAUDE_SKILL_DIR}/models/*.md`, each an exact id.
- Compare names in lowercase, without `claude-`, `[1m]` or a date at the end, a dot or a space read as a hyphen.
- Typed with a model: go on when yapus runs it, a heading holds it, or the vendor lists it, for Claude in the headings of `shared/model-migration.md` of the `claude-api` skill, for GPT on OpenAI's model page. When yapus does not run it yet, say so in the pull request. Any other name: say which names you know and stop.
- Typed without one: with one model uncovered, name it and go on; with several, list them, ask which and wait; with none, say so and stop.

## 2. Take a place

Make a worktree on the branch `feat/prompts-for-<model>` from the default branch's remote tip, and the directory `.yapus/plans/<YYYY-MM>/prompts-for-<model>/` in the main checkout, the model's name without `claude-` and with hyphens for dots. The run's own files go into that directory, every other change into the worktree.

## 3. Read the records

Run `/orchestra:agent-report`, show the report and go on: read the launch record whose path it prints. Count by agent, for this model alone, the returns that were refused, with the reason, and those whose `status` is none of `DONE`, `PARTIAL`, `QUESTIONS` and `BLOCKED`, since that field holds the first word of a return. Count apart, among the second, a return that only waits for a review or a command the agent itself started. For a GPT model count the rows whose `hook` is `codex` in their place, by their `status`: `answered`, `failed` or `stopped`. A refused launch names no model; read it by agent and reason. Say when the model has no rows yet. Write what repeats into `research.md`, with the number of rows and their dates.

## 4. Read the guide

- Load the `claude-api` skill for its files and follow none of its procedures. Read the model's section in `shared/model-migration.md` with the older ones it builds on, and in `shared/prompt-audit.md` the rule for a line, the patterns and the keep list.
- Have one `orchestra:web-researcher` look for a newer prompting page of the vendor and for published measurements on this model. For a GPT model the vendor's pages take the place of the bundled guide.
- Read the file of the model's family in `models/`, its last column first.
- A model without a guide starts from the nearest older one of its family; call that a starting point wherever you use it.

Add to `research.md` each advice that could change a text here, with its source, and whether it is a vendor's word or a measurement.

## 5. Read every text as its reader

Take every text that reaches the model: agent definitions, skills, the prompts of workflows, what hooks put into a session or refuse with, the sentences in their code, the briefs of Codex workers, standards and project rules. Read each one with the tools its reader holds, on the installed version of Claude Code or Codex, for a terminal session, a headless one and a worktree beside the checkout. The looks:

1. An order the reader cannot carry out, with its tools, in its session or at that moment.
2. A false sentence on the program, a tool, a path or a command. Check it in the code, in the documentation or by running it.
3. A choice that has no true answer in some case.
4. Two texts one reader gets, or two parts of one text, that cannot both be obeyed.
5. An order or a text that is meant for someone other than the one who gets it.
6. A line that a source of step 4 or a count of step 3 speaks against.

Leave style alone where no source or count asks for a change.

Read twice:

- Yourself, one text at a time. Put each order and each claim of a text to every look and write its row before you open the next text. Correct the row when a later text or a reviewer shows a fault in it.
- Then by reviewers who know none of your findings. Write the texts into groups of up to about 30,000 characters, each group a file in `groups/` of the run's directory, every text under its path, and of code only the sentences that reach the model, each with its line. Group by the agent that gets the texts, split what one agent gets by the moment it arrives, and put a text that several agents get into a group of each. Launch one `orchestra:diff-reviewer` a group, all in one message, and tell it which agent gets these texts and when: the group's file stands for the diff, everything in it is in force and to be judged whole, looks 1 to 5 are the criteria, and the run's other files stay closed. Look 4 between two groups stays yours. Check what they return as look 2 says and add what holds. When the groups outnumber the launches left, two kept for step 8, take the texts that most sessions get first and name the rest in the pull request.

Write `inventory.json` before the first repair:

`{ "model": "<id>", "texts": [{ "path", "readers", "verdict", "reason" }], "findings": [{ "path", "quote", "fault", "source", "action" }] }`

`verdict` is `changed` or `kept`, `quote` is copied from the text, `fault` says what goes wrong and for whom, `action` is `repair` or `proposal`. Each text that holds an order or a claim is a row of its own; files that hold none are one row with a glob.

## 6. Repair

- Repair a finding in every text that rests on the same fact, one intent a commit, with the tests that hold its words. Before every commit, the one that raises the versions included, run the check as `YAPUS_VERSIONS_BASE=HEAD npm run test:affected`: the versions tests read commits, so without it they fail from the first committed change of a plugin until its raise is committed.
- A guard on a step that cannot be undone, an approval the person keeps and a form a program reads keep their meaning.
- Write one text for all its readers. Where one model needs something else, name the model in a line of that text, and carry no wording tuned on a small model to another one (<https://arxiv.org/html/2606.20512>). A refusal names what was refused and hints at no other way to do it (<https://arxiv.org/html/2611.37500>).
- Change no model and no effort. When a source or a count speaks for another effort, propose it with what a trial would cost.
- When only a trial can show the effect of a text, read `${CLAUDE_SKILL_DIR}/trial.md` and propose one. Run none before the person's yes.

## 7. Keep what was learned

Put a section for the model at the top of its family's file in `.claude/skills/adapt-prompts/models/` of the worktree: the exact id as the heading, one row for each decision that changed a text or kept one against the guide. A source is one that a reader of the repository can open, or an own count marked so, with its rows, their dates and the model they ran on. Answer the last column of the older section, or carry the question over. Delete the section of a model yapus no longer runs, and keep from it a number that still decides something.

Update the pages for people that the repairs made false.

## 8. Have it read

Launch one `orchestra:diff-reviewer` on the whole diff, with the paths of `inventory.json` and `research.md` and these criteria: every finding marked `repair` is repaired and nothing else changed but the tests that hold those words, the notes and the pages; each order can be obeyed together with the others; each can be obeyed with the tools its reader holds; the notes say what the inventory and the research say. Name no conclusion of yours. Repair what it finds, as ORCH-7 says.

## 9. Land

Raise the versions by `.claude/rules/versions.md`, run the checks of `.claude/rules/test-loop.md`, push the branch and open one pull request. It names what was found and repaired, what no trial has shown, what no reader has read, and each proposal with its cost: sessions, dollars or share of the weekly limit.

Open no pull request, and say what stands, when a permission is missing, when a test cannot be repaired, or when another open pull request already raises one of the same plugins. In this last case push the branch and name the pull request it waits for.
