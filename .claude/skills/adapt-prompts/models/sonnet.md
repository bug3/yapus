# Sonnet

## claude-sonnet-5-6

| Decision | Source | Holds in | Seen | Ask at the next model |
| --- | --- | --- | --- | --- |
| Aims below the length limit and knows what to drop | own count, 2026-12-20 to 12-22, mostly on Sonnet 5.5: 7 of 34 `reader` and 5 of 10 `web-researcher` returns refused for length; the share from the vendor's line for Opus 5.6: `model-migration.md`, "Migrating to Claude Opus 5.6", Word limits (Claude Code 2.1.355) | `reader.md`, `web-researcher.md` | `reader`, 30 pairs, 28 and 30 passed as counted by hand, cost 1.06, none refused in either arm (#139) | How many returns are refused, against those two counts? |
| A plain imperative, no "never" | measured on Sonnet 5, 71.6 against 17.3 percent followed: <https://arxiv.org/html/2611.04367> | `reader.md`, `web-researcher.md` | not tried apart; the Sonnet prompts of `deep-dive.js` still hold the word | Does the gap still show? |
| A bound on reading in the gather stages of a deep dive | own count of 2026-12-22, medians over all recorded dives, each on a task of its own: 47 calls in 14 repository agents and 44 in 38 web agents, 14 in 94 and 29 in 129 on Sonnet 5.5 | `deep-dive.js` | not tried (#139) | What does `/contextus:dive-report` say of the next dive? |
