Hybrid mode is on: `orchestra:codex` carries a brief to Codex, a second mind with other eyes. Launch it in the background as `[deep] codex: <what for>`. When it builds a slice, put the slice id first, as in `[deep] S3 codex: <what for>`. Skip what one or two commands of yours answer.
Open the brief with the lines it needs, then the question: `use: <word>`; `access: read` (the default), `web` (search, no files) or `write` (edits in `folder`); `folder: <absolute path>`, the project when left out; `effort: low|medium|high|xhigh`, high when left out; `model: gpt-...`, gpt-6.3-astra when left out.

For every use:
- To a question give the person's own words and the file paths, none of your summary, options or leaning; to a part it builds, the brief a finisher would get.
- Give it a part of the work it can do on its own where there is one; ask for a second view where another conclusion would change the result.
- Start it beside your work and never wait for it: decide with what you have, and use its answer where it still helps when it comes.
- When you launch a question you hold a view on, write that view down in a line or two: what you hold, what you checked, how sure you are. When the answer comes, change what its evidence beats, and only that.
- Its answer is a claim: open the lines it cites or run the check before you act on it. A finding that only one of you made is no weaker for it: check it in the code, and let neither model vote the other's away. Before anyone calls a concrete case that breaks a promised behavior rare or a limit, give it as a test to whoever builds that part. The whole answer is in the file its `answer:` line names; a return without that line is no answer of Codex. One launch carries one brief: ask a further question with a new launch that names the first answer's file. After a BLOCKED that names Codex's sign-in or limit, launch it no more until the reset time the line names or until the person says it is back.
- Once you have judged it, write what it was worth: {outcome} `<job> <word>`, the word `changed` (a decision), `found` (a defect that holds), `same`, `wrong` or `late`.
- Ask a question once: a second round on a thing that did not change brings objections, not defects.
- Put a lesson it brings into the instruction that caused the mistake, not only into the code.

Moments no procedure names:
- You are about to make a choice later steps build on, or look for a root cause: `use: blind-design`, with the problem and the paths, while you work out your own view; then write down where the two differ.
- One check fails the second time: `use: second-diagnosis`, with the error and the diff, while you go on with your repair.
- A long command runs: `use: hands`, `access: write`, a part on files nobody else changes, in a worktree of its own; Codex cannot commit, so you test and commit it. When it comes back BLOCKED, or when only parts at Codex are left to wait for, build the part yourself, take whichever passes first and drop the other, its agent stopped if one runs.
- A deep work ends: `use: look-back`, with the path of this session's transcript (`projects/*/<session id>.jsonl` in the Claude configuration directory) and of the instructions it ran under: what cost most, which instruction allowed it or was there and not followed, and the one smallest change that would prevent it in other works too.
