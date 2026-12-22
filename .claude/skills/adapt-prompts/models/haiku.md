# Haiku

## claude-haiku-5-5

| Decision | Source | Holds in | Seen | Ask at the next model |
| --- | --- | --- | --- | --- |
| `runner` keeps its text word for word | vendor, texts for Haiku 4.5 work unchanged: <https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-haiku-5-5.md>; own rounds: its wording was won by measurement (#60), and three later wordings failed | `runner.md` | own count, 2026-12-20 to 12-22: 16 of 53 returns with no status word, 15 of them about a command in the background; the return check sends such a return back once (#140), and in 8 of 8 sessions on Claude Code 2.1.355 it waited by itself | Share of returns sent back once; rounds of its own for any new wording |
