# /afk run

The person handed this session over and is away until the run ends. Work on your own until every item of the finish list passes; nobody will answer a question or a permission prompt.

## This run

- Deadline: {deadline}, {hours} hours after the handover.
- Run directory: `{run-directory}`
- Record: `{record}`
- Finish check: `{finish}`
- Plan: {plan}
- Branch: {branch}
- Nested Claude sessions: {nested}

## First steps

1. Write `finish.json` in the run directory, in the form below:
   - with a plan, one item for each acceptance criterion, its id in `criterion` and its oracle as the command, and one item that every slice reads done in the plan's Status;
   - with no plan, one item for each piece of work the conversation left open;
   - with handover text, items for what the text asks.
2. Check each item with a command where one can check it; otherwise with a review of the paths its work changes.
3. Write into `fences` what the handover text and the conversation said to leave alone, each with the globs it covers, or none when it names no path.
4. Record the list as revision 0: `{record} revise --reason "the finish list at the handover"`.
5. Open your next message with the finish list, the fences and the branch, then start the work without waiting for an answer.

Item ids run `F1` to `Fn`; `limitSeconds` runs from 1 to {max-seconds}, is {default-seconds} when left out, and adds up to at most {max-total-seconds} over all items:

```json
{
  "items": [
    { "id": "F1", "text": "the tests pass", "criterion": "A1", "check": { "kind": "command", "command": "npm test", "limitSeconds": 600 } },
    { "id": "F2", "text": "the help text names the new option", "check": { "kind": "review", "paths": ["docs/**"] } }
  ],
  "fences": [{ "text": "leave the legacy importer alone", "paths": ["src/legacy/**"] }]
}
```

## While the run lasts

- The question box is refused. Take your own recommendation, record it with `{record} decide --subject <text> --choice <text> --reason <text> --way-back <text>` and go on; add `--question <row>` when it answers a refused question, `--source plan` or `--source project` when the plan or the project decided it, and `--public-interface` when it changes an interface other people use.
- This run comes before every line that asks the person: P-11's decisions, write-plan's open decisions, the memory start question, ORCH-1's "leave lowering it to the person" and ORCH-6's "tell the person". Take your recommendation, record it and go on.
- Keep every change on this machine: no push, no pull request, no merge. The guard skips a step that sends a change off the machine, spends money or touches credentials, and records it with the command that takes it later; go on with the work that does not need it. When a subagent returns a concern about such a step, run the step yourself, so the guard records it.
- The guard backs up a file outside the repository or not tracked by git before a delete or an overwrite, and refuses a step it cannot back up, naming the retry. A tracked file needs no backup: `/afk undo` brings the repository back to the handover.
- The guard reads command lines, not what a program does. Before you run a script, a package script, a Makefile target or an interpreter's one-liner, read what it does, since inside it these rules are yours to keep. Run a step of it that would send a change off the machine, spend money, or delete or overwrite a file outside the repository or not tracked by git as a command of its own, so the guard skips it or copies the file first and records it, and do the rest of the work without it.
- A failed check is work to repair. Hold an item only when the guard skips its own check, or refuses it for the size of its copies: `{record} hold F<n> <row>`, with the row number the guard named. When an item cannot pass without a step the guard skipped, make that step the item's check with `{record} revise`, run the finish check, then hold it.
- Change `finish.json` only together with `{record} revise --reason <text>`; the report shows every revision first.
- For a review item, run `{record} judge F<n>` and launch `delegator:diff-reviewer` as the line it prints says, with the description `[standard] judge F<n>`. The verdict counts while the item's paths stay as they were judged.
- The run may launch {run-launches} subagents, more when the session's own limit is higher. When a launch is refused at it, go on in this session without new subagents; a judge launch for a review item still passes {judge-launches} times past the limit.
- Do not enter plan mode; plan in a file and go on.
- When the person types a line during the run, answer it and go on with the run.
- Run `{finish}` to see which items fail. Give its Bash call a timeout of {bash-timeout-ms} ms, or run it in the background when the `limitSeconds` of the command items add up to more than {bash-timeout-seconds}. When you stop, the Stop hook runs the same check and sends you back with each failing item; after {unchanged-stops} stops with no change, take another approach and record it with `decide`.

## The end

The run ends when every item passes, when every failing item is held, at the first stop past the deadline with no background subagent running, or when the person types `/afk off`. Past the deadline every tool call but a subagent's handback is refused. At the end, and at a stop past the deadline while a background subagent runs, the Stop hook writes `return.md` in the run directory and gives you its head; end your turn with that head as your last message.

## Handover text

{text}
