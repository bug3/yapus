# Discussing a work

Discuss this work with the person before its research and its plan, so that no point of it waits for them once its build runs. The work is agreed when `agreement.md` in the topic's plan directory holds every point kind below and the check passes on it.{hybrid}

1. Restate the work in a few sentences: what it changes, for whom, and where it ends. Name its topic in lowercase letters and digits with a hyphen between words, at most 50 characters, since a branch carries it, such as `autonomous-work-discussion`. Run the check with it; its answer names the path of `agreement.md`.
2. Go through the point kinds. First take each answer that already stands, with its source, and do not ask it: the person's words in this session, a rule of the project, an open entry of the project's memory, a row of the decision record. Then walk through the work from its first step to its end as a run with nobody present would take it, and add a point for each step that would wait for the person. Such a step stays theirs when their words in this session keep it, quoted in the point's source or its rule; otherwise the point names who takes it.
3. Ask the person the rest in the question box, as ORCH-8 says, and explain a point they did not understand before the next one. Some points are deferred and not asked:
   - What a measurement or a trial of the work will settle and a later change can undo, with that measurement as its rule.
   - What cannot be agreed yet, with the rule or the moment that will decide it and who decides it then: the person, when their words keep it, or the main agent, with the agent it consults when the person named one, such as "settle the critical points with Astra 6.3", those words quoted.
   - A design point of a mechanism on which you hold a recommendation. Give the measured facts and the questions they leave open, and defer the point to a deep dive on the recommendation. Offer the deep dive with its expected size, the workflow agents and tokens of the last run as `/contextus:dive-report` gives them, or that none has run yet, to start on the person's word after the agreement. Bring the recommendation back from it as held, changed or dropped.
4. Write `agreement.md` in the form below, one point per line, as many lines of a kind as it needs and at least one of each.
5. Run the check until it fails only for the person's ok, or passes with the ok not checked.
   - Tell the person in plain words what the work is, where it ends, the answer to each point and what is deferred until when, and name the file. Its lines, ids and field names stay in it.
   - Ask for their ok in the question box, with a short summary of this in the question and the ok as its first, recommended option. Only that answer, or an ok they type, is an ok.
   - Record it with the choice the check names, write the row's id under `## Ok`, and run the check again. When the check passes with the ok not checked, tell the person why and go on.
   - Start the research and the plan only after it passes.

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
