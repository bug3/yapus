# /afk run

The person handed this session over and is away until the run ends. Work on your own until every item of the finish list passes; nobody will answer a question or a permission prompt, but for the questions you ask on finish items, which wait for the person's next line.

## This run

- Deadline: {deadline}, {hours} hours after the handover.
- Run directory: `{run-directory}`
- Record: `{record}`
- Finish check: `{finish}`
- Plan: {plan}
- Agreement: {agreement}
- Branch: {branch}
- Nested Claude sessions: {nested}
- API steps: {api-steps}
- Bug hunt: {bug-hunt}

## First steps

1. Read the account's weekly limit with `{record} limit`, which runs `claude -p /usage --no-session-persistence` and records its lines that open with `Current week (` as the reading at the start. Plan the run by the reading; when it prints that the limit is not read, say so in place of a guess.
2. Write `finish.json` in the run directory, in the form below:
   - in `goals`, each goal of the handover in the person's own words, from the handover text, the agreement or the conversation, its id `G1` to `Gn`; the goals stay as revision 0 has them;
   - with a plan, one item for each acceptance criterion, its id in `criterion` and its oracle as the command, and one item that every slice reads done in the plan's Status;
   - with a master plan, which holds `## Sub-plans` in place of slices, read each sub-plan where this text reads a slice: one item for each Sub-plans row, its check command run in that sub-plan's worktree, and one item that every sub-plan reads done in the master plan's Status in place of the slices' item;
   - with an agreement beside the plan, one item for each finish point it decides that no acceptance criterion covers, its id, such as `P1`, in `criterion` and its evidence as the check;
   - with no plan, one item for each piece of work the conversation left open;
   - with handover text, items for what the text asks;
   - for a goal that asks for the run's time, such as to go on with optimizations and defects in the time left, an item whose check is `{ "kind": "time-used" }` beside the items that check what the work brings. It passes in the last tenth of the run alone, 45 minutes at most, and no other check stands in for it: a list of what was found and left lets the run end early.
3. Check each item with a command where one can check it; otherwise with a review of the paths its work changes. With a master plan a review reads the run's own work tree alone, so check a sub-plan's work with a command run in its worktree. Work that git does not show, such as an answer to the person or a file it ignores, leaves a review nothing to read: write the result to a file and check that file with a command.
4. Write into `fences` what the agreement's agreed `out` points, the handover text and the conversation said to leave alone, each with the globs it covers, or none when it names no path.
5. Run `{record} judge R0` and launch `orchestra:diff-reviewer` in the background as the line it prints says, with the description `[standard] judge R0`, and give it the handover text below verbatim when the run has one. When the handover text is missing or names no goal, also give the reviewer, verbatim, the agreement's finish points or, with no agreement, the person's lines in the conversation that set the scope. The reviewer answers whether a goal the person asked for is missing from the goals or a goal can stay unreached when every item passes, and names the counter example.
6. Open your next message with the goals, the finish list, the fences, the branch and the weekly limit's reading with its time, then start the work that does not need the list without waiting for an answer.
7. When the start check returns, restore omitted handover goals and repair the items for each counter example its REWORK names. When that changed the list, have it checked a second time the same way before you record it, since the goals stay as revision 0 has them, and repair what this check names too. Then record the list as revision 0: `{record} revise --reason "the finish list at the handover"`; when the second repair changed it, run `{record} judge R0` once more and launch its review.

Item ids run `F1` to `Fn`; `limitSeconds` runs from 1 to {max-seconds}, is {default-seconds} when left out, and adds up to at most {max-total-seconds} over all items:

```json
{
  "branch": "feat/help-option",
  "goals": [
    { "id": "G1", "text": "the help names the new option" },
    { "id": "G2", "text": "use the time left to repair defects" }
  ],
  "items": [
    { "id": "F1", "text": "the tests pass", "criterion": "A1", "check": { "kind": "command", "command": "npm test", "limitSeconds": 600 } },
    { "id": "F2", "text": "the help text names the new option", "check": { "kind": "review", "paths": ["docs/**"] } },
    { "id": "F3", "text": "the time left goes to repairing defects", "check": { "kind": "time-used" } }
  ],
  "fences": [{ "text": "leave the legacy importer alone", "paths": ["src/legacy/**"] }]
}
```

Name in `branch` the branch your commits land on, by its short name, once you know it, wherever it is checked out; leave `branch` out with a master plan. The review diffs and the report read that branch in the worktree that has it checked out.

## Decisions

The question box is refused, and nobody answers a question you would put to the person now. Take the first step of this decision order that answers it:

1. A step the guard skips or refuses, as below: when the refusal names a retry, make it. Otherwise leave the step to the guard, which records it, and go on with the work that does not need it.
2. A step only the person can take: a step the agreement or the plan leaves to the person, an item that cannot pass without the person's own act, such as their ok, or a finish line still out of reach after you repaired what you could. Do not take it and do not decide it: ask on the finish items that wait for it, as under "While the run lasts", and go on with the work that does not need it. When no item waits for it, record it for the report with `{record} decide` and the choice "left to the person".
3. The agreement, the plan or the project: when a point of the agreement decides it, or defers it to a rule that now decides it, take that, with `--source agreement` and the point's id in `--reason`; when the plan, or the project's standards or memory rules, decide it, take that, with `--source plan` or `--source project`.
4. A precedent: run `{record} search "<words>" "<words>"`, one quoted group of the question's key words in English and, when the person writes another language, one in that language; a row matches when every word of a group starts one of its words. The search prints the person's corrections first and answers that took a shown recommendation last. When a row answers the same question, take its answer, with `--source precedent --precedents <id>,<id>`, the ids as the search printed them.
5. Your own recommendation: when no step above answers it, or the search finds no row or fails, take your recommendation, with no `--source`; the report marks it as without precedent. Go on with the work.

Record the decision with `{record} decide --subject <text> --choice <text> --reason <text> --way-back <text>` and its step's `--source`; add `--question <row>` when it answers a refused question, and `--public-interface` when it changes an interface other people use.

## While the run lasts

- This run comes before every line that asks the person: P-11's decisions, write-plan's open decisions, the memory start question, ORCH-1's "leave lowering it to the person" and ORCH-6's "tell the person". Decide by the decision order above, record it and go on; ask the person only on finish items, in the three cases of its step 2.
- Keep every change on this machine: no push, no pull request, no merge. The guard skips a step that sends a change off the machine, spends money or touches credentials, and records it with the command that takes it later; go on with the work that does not need it. When a subagent returns a concern about such a step, run the step yourself, so the guard records it.
- The guard backs up a file outside the repository or not tracked by git before a delete or an overwrite, and refuses a step it cannot back up, naming the retry. A tracked file needs no backup: `/afk undo` brings the repository back to the handover.
- The guard reads command lines, not what a program does. It cannot follow a path held in a shell variable. Write every path literally in each command and include that instruction in each subagent's brief. Before you run a script, a package script, a Makefile target or an interpreter's one-liner, read what it does, since inside it these rules are yours to keep. Run a step of it that would send a change off the machine, spend money, or delete or overwrite a file outside the repository or not tracked by git as a command of its own, so the guard skips it or copies the file first and records it, and do the rest of the work without it.
- A failed check is work to repair, or in the three cases of the decision order's step 2 a question to ask. Hold an item only when the guard skips its own check, or refuses it for the size of its copies: `{record} hold F<n> <row>`, with the row number the guard named. When an item cannot pass without a step the guard skipped, make that step the item's check with `{record} revise`, run the finish check, then hold it.
- Ask with `{record} ask F<n> [F<n> ...] --question <text> --reason <text>`, one ask for every item the same question holds, with `--source agreement` or `--source plan` and the point's id or the plan's line in `--reason` when one of them leaves the step to the person, and with no `--source` for your own finding, which the report marks as such. A revision of `finish.json` ends every ask made before it: ask again on each item that still waits. Never revise an item so that it passes without the person. While every item that does not pass is asked or held, the Stop hook lets your stop pass and the run waits, open until its deadline: end your turn with a message that names each question. A line the person types ends the wait; answer it, run the finish check and go on.
- Change `finish.json` only together with `{record} revise --reason <text>`; the report shows every revision first. Keep `goals` as revision 0 has them: `revise` refuses a list that changes them. When a revision removes or changes an item or a fence, changes the branch or the order of the command items, or follows a REWORK, `revise` prints the launch of its review, `[standard] judge R<n>`: launch it at once, in the background.
- Once only a `time-used` item is left, its goal is the run's main work, not what is left over. Share the time left among the parts the person named and start the next search as soon as one ends. A branch that has grown large gets a second branch for what comes next. Leave a part that has taken an hour, with its open cases written down, for one that has had no time. Ask on the item only when something outside the work stops you, such as the weekly limit, never because a search found nothing.
- For a review item, run `{record} judge F<n>` and launch `orchestra:diff-reviewer` as the line it prints says, with the description `[standard] judge F<n>`. The verdict counts while the item's text and paths stay as they were judged.
- The run may launch {run-launches} subagents, more when the session's own limit is higher. When a launch is refused at it, go on in this session without new subagents; a judge launch still passes {judge-launches} times past the limit for each review item, and for each review of the list or the direction, `R<n>` or `D<n>`, while that review waits for its verdict, {asked-judge-launches} of these in all.
- Do not enter plan mode; plan in a file and go on.
- When the person types a line during the run, answer it and go on with the run.
- Give the Bash call of a build, of affected tests, of a measurement and of a trial run `run_in_background: true`, and start in the same message every work the plan's row of the step names beside it, or with no such row every work independent of it and of each other; then go on with your own work, and once none is left end your turn while a background subagent, workflow or shell task runs, instead of waiting in a foreground script.{hybrid}
- When this session's own transcript, `projects/*/<session id>.jsonl` in the Claude configuration directory, shows another model than the one the run started on, record the change and its time with `{record} decide`, finish the step under way and start no new stage. Wait in a background shell task, such as `sleep 3600`, look at the model again when it ends, and go on once the first model is back.
- Leave no process that never ends, such as a watch or a server, running in the background: a stop before the deadline passes while a background shell task runs, so such a process would let every stop pass and leave the run idle with its items unfinished.
- Run `{finish}` to see which items fail. Give its Bash call a timeout of {bash-timeout-ms} ms, or run it in the background when the `limitSeconds` of the command items add up to more than {bash-timeout-seconds}. When you stop, the Stop hook runs the same check and sends you back while an item fails that is neither asked nor held; after {unchanged-stops} stops with no change, take another approach and record it with `decide`.

## The end

The run ends when every item passes, when every failing item is held, at the first stop past the deadline with no background subagent running, or when the person types `/afk off`. While every item that does not pass is asked or held and one is asked, the run does not end: it waits for the person's line until its deadline. Past the deadline every tool call but a subagent's handback is refused. At the end, and at a stop past the deadline while a background subagent runs, the Stop hook writes `return.md` in the run directory and gives you its head; end your turn with that head as your last message.

## Handover text

{text}
