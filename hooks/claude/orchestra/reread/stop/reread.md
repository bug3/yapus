This session changed {lines} lines and has not hunted for its own defects yet. Do it now, once, before you end: in this session, with no subagent. Reviewers that read sixteen finished changes of this size named one to five defects in every one of them, so expect some here.

1. Print the whole diff, new files too, in parts of at most 25,000 characters, a call each: a longer output is cut to a preview. Take it as another hand's work.
2. Go through it hunk by hunk. For each, open what it meets and you have not read yet: every caller, the dependency's own code, the settings and defaults that reach it. Then try on it:
   - an absent, empty, repeated or hostile input;
   - a second request between each read and its write, and a stop between two writes;
   - each setting and environment other than the one you tested;
   - data already stored, and callers written for the old behavior;
   - what the old code refused, threw or guaranteed, and the new code does not.
3. Before the first repair, write the list out in your turn, a line for each suspicion: its file:line, the input or order that triggers it, the wrong result, and the run that proves it or the line that rules it out. That a case is rare rules nothing out.
4. Repair what holds, each with a test that fails before the repair, and let the checks pass again.
5. Then give the person your whole report again, with the defects this hunt found and repaired and what stays open.
