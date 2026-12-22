# Discussing a work

Discuss this work with the person before its research and its plan, so that no point of it waits for the person once its build runs. The work is agreed when `agreement.md` in the topic's plan directory holds every point kind below and the check passes on it.

1. Restate the work in a few sentences: what it changes, for whom, and where it ends. Name its topic as a plan directory is named: lowercase letters and digits with a hyphen between words, at most 64 characters, such as `autonomous-work-discussion`. Run the check with it; its answer names the path of `agreement.md`.
2. Go through the point kinds. Take, with its source, each answer that the person's words in this session, a rule of the project or a row of the decision record already give, and do not ask it. Then walk through the work from its first step to its end as a run with nobody present would take it, and add a point for each step that would wait for the person. A point, agreed or deferred, keeps a step for the person only when the person's words in this session keep it, quoted in its source or its rule; otherwise it names who takes the step.{hybrid}
3. Put the rest in your message as numbered points, the most consequential first and at most five at a time, each in plain words with what changes for the person and your recommendation. Explain a point the person did not understand before the next one. Do not ask what a measurement or a trial of the work will settle and a later change can undo: defer it with that measurement as its rule. Defer a point that cannot be agreed yet, with the rule or the moment that will decide it and who decides it then: the person, when their words keep it, or the main agent, with the agent it consults when the person named one, such as "settle the critical points with Astra 6.3", quoting those words. On a design point of a mechanism where you hold a recommendation, give the measured facts and the questions they leave open first, and defer the point to a deep dive on the recommendation, offered with its expected size, the workflow agents and tokens of the last run as `/contextus:dive-report` gives them, to start on the person's word after the agreement; bring each recommendation back from it as held, changed or dropped.
4. Write `agreement.md` in the form below, one point per line, as many lines of a kind as it needs and at least one of each.
5. Run the check until it fails only for the person's ok. Then tell the person in plain words what the work is, where it ends, the answer to each point and what is deferred until when, without the file's lines, ids or field names, and name the file. Ask for their ok in plain text, not with the question box; record it with the choice the check names, write the row's id under `## Ok`, and run the check again. When the check passes with the ok not checked, tell the person why and go on. Start the research and the plan only after it passes.

{record}

The check, with the topic in place of `<topic>`:

{check}

The form:

```markdown
## Work

<the work restated>

## Points

- P1. finish, agreed: <a finish line>; evidence: <the command, or what the person will see>; source: <where the answer comes from>
- P2. <kind>, agreed: <the answer>; source: <where the answer comes from>
- P3. <kind>, deferred: <what stays open>; rule: <the rule or the moment that decides it>; decides: <who decides it then>
- P4. <kind>, not arising: <why this work has none>

## Ok

- Row <the id of the person's ok in the decision record>
```

## Point kinds

{kinds}
