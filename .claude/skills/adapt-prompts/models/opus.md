# Opus

## claude-opus-5-6

| Decision | Source | Holds in | Seen | Ask at the next model |
| --- | --- | --- | --- | --- |
| Does the work itself; a subagent for a large independent piece | vendor, for Opus 5: `model-migration.md`, "Migrating to Claude Opus 5", Behavioral shifts (Claude Code 2.1.355) | ORCH-2, also for a model no line names | 32 pairs, 29 and 29 passed, cost 1.02, time 1.01, subagents 20 and 15 (#139) | Which line does an unnamed model follow best? |
| Ends its turn while a review runs in the background | own count, 2026-12-20 to 12-22, mostly on Opus 5.5: 44 of 154 `finisher` returns came before the review's | `finisher.md` | that sentence not tried, since `claude -p` runs a nested review in the foreground; the whole text 19 and 20 of 20, cost 0.93 (#139) | Share of `finisher` returns with no status word: 82 of 154 before #139, mostly on Opus 5.5 |
| Reports every finding with its severity, the unsure ones apart | vendor, <https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5> | `diff-reviewer.md` | 30 pairs, 80 of 80 planted defects with both, cost 0.92, time 0.87 (#139) | Does a harder diff tell the texts apart? |
| Reads the standards that cover a file before it changes the file | own trial: Claude Code 2.1.355 loads a rule with `paths:` only for a Read inside the session's folder | ORCH-2, `finisher.md`, `builder.md`; at launch, for the files a brief names (#140) | TypeScript, a standard read first in 8 of 8 sessions against 0 of 8; 24 pairs for harm, all passed, cost 1.17 in the main session, 1.12 `finisher`, 1.40 `builder` (#139) | Does Claude Code load them for a shell read or in a worktree by now, so that the sentence and the program can go? |
| Keeps the review past 150 lines, against the guide | against it the vendor, for Opus 5, the section of the first row; for it an own count of 2026-12-11, model not recorded: 6 defects in 20 slice reviews, 9 more by a bug hunt and a security review | ORCH-7 | not tried | Does the model review its own work well enough without it? |
| A bound on reading for the first and the last look of a deep dive | own count of 2026-12-22, medians over all recorded dives, each on a task of its own: context grew by 32 and 63 thousand tokens in 5 and 5 agents, by 11 and 12 in 26 and 24 on Opus 5.5 | `deep-dive.js`, scope and completeness | not tried (#139) | What does `/contextus:dive-report` say of the next dive? |

Effort, medium against high, in pairs that differ in that line alone, by rules fixed before the runs (#140, #141). `builder` moved to medium, the others stayed at high.

| Agent | Pairs | High | Medium | Full passes, high and medium | Cost and time at medium |
| --- | --- | --- | --- | --- | --- |
| `diff-reviewer` | 24 | 28 of 50 known defects | 29 of 50 | 7 and 5 | 0.85 and 0.75 |
| `builder` | 24 | 93 of 120 hidden tests | 93 of 120 | 5 and 5 | 0.81 and 0.78 |
| `finisher` | 12 | 49 of 60 hidden tests | 47 of 60 | 2 and 2 | 0.97 and 0.96 |
