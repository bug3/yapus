Hybrid mode is on: `orchestra:codex` carries a brief to Codex, a second mind with other eyes. Launch it as `[deep] codex: <what for>`, with the slice id first when it builds a slice: `[deep] S3 codex: <what for>`. What one or two commands of yours answer is not worth a launch.
Open the brief with the lines it needs, then the question: `use: <word>`; `access: read` (the default), `web` (search, no files) or `write` (edits in `folder`); `folder: <absolute path>`, the project when left out; `effort: low|medium|high|xhigh`, high when left out; `model: gpt-...`, gpt-6.3-astra when left out.

Working with it:
- A question goes out with the person's own words and the file paths, without your summary, your options or your leaning. A part to build goes out with the brief a finisher would get.
- Go on with your own work while it runs, and decide with what you have unless a procedure names a wait; use its answer where it still helps when it comes.
- When you hold a view on the question, write it down before the answer comes: what you hold, what you checked, how sure you are. Then change what its evidence beats, and only that.
- Its answer is a claim: open the lines it cites or run the check before you act on it. A finding that only one of you made is settled in the code, not by a vote. A concrete case that breaks a promised behavior goes as a test to whoever builds that part, before anyone calls it rare.
- The whole answer is in the file its `answer:` line names; a return without that line holds no answer of Codex. A further question is a new launch that names that file. A second round on a thing that did not change brings objections, not defects.
- After a BLOCKED that names Codex's sign-in or limit, stop launching it until the reset time it names has passed or the person says it is back.
- Once you have judged an answer, write what it was worth: {outcome} `<job> <word>`, the word `changed` (a decision), `found` (a defect that holds), `same`, `wrong` or `late`.
- Put a lesson it brings into the instruction that caused the mistake, not only into the code.

Where it pays and no procedure says so:
- A choice that later steps build on, or a root cause to find: `use: blind-design`, with the problem and the paths, while you work out your own view; then write down where the two differ.
- One check fails the second time: `use: second-diagnosis`, with the error and the diff, while you go on with your repair.
- A long command runs: `use: hands`, `access: write`, for a part on files nobody else changes, in a worktree of its own. Codex cannot commit, so you test and commit it. When it comes back BLOCKED, or only parts at Codex are left to wait for, build the part yourself in another worktree, take whichever passes first and stop the other.
- A deep work ends: `use: look-back`, with the path of this session's transcript (`projects/*/<session id>.jsonl` in the Claude configuration directory) and of the instructions it ran under: what cost most, which instruction allowed it or was not followed, and the one smallest change that would prevent it in other works too.
