# A master plan and its sub-plans

Build a master plan and its sub-plans by the procedure in `SKILL.md`, and where a line below differs from it, by that line.

## Decide the cut

- A master plan always gets a plan review.
- In the batch of open decisions ask, as one question, whether the cut and the depths stand: show its Sub-plans rows and the decision that weighs the split's gain against what it adds. When the answer changes them, show the changed rows again in one question.
- The answer that they stand is the person's one approval of the master plan and its sub-plans. No sub-plan's plan is written or built before it.

## Plan the sub-plans

- Once the answers are folded in, launch in one message an `orchestra:plan-writer` for each deep sub-plan that waits for none, and for a waiting one when the sub-plans it waits for are done. It writes `sub-plans/<part>/plan.md` inside the master's directory.
- Name the master plan and, when one lies beside it, the `agreement.md` in that brief and in the brief of its plan review. Take each open decision of a sub-plan's plan from them and record it in that plan's Decisions; ask the person only what the procedure leaves to them.

## Build the sub-plans

- Start at once each sub-plan that waits for none, or only for ones that are done, and whose files no running sub-plan changes.
- Its depth sets its process. A deep one goes by the procedure, in its own directory and branch, with a worktree of its own on that branch where its commits land and its checks run. A quick one you build from its row; a standard one goes from its row to one `orchestra:builder`. Both are built in a worktree on their branch, you commit one intent per commit, and then one `orchestra:diff-reviewer` reads the whole diff, with the path of that worktree, whatever its size.
- Start every launch for a sub-plan with the work's depth and its id, such as `[deep] SP2 ...`, and for a slice of a deep one with both ids, such as `[deep] SP2 S3 ...`. Name both ids in the finisher's brief too.
- Leave the main checkout on its branch; a sub-plan's branch lives in its worktree.
- Update the master plan's Status each time a sub-plan is done.

## Branches and pull requests

- Each sub-plan has a branch and a pull request of its own to the default branch, with no branch in between. One that waits for none starts from the default branch. A waiting one starts from the default branch once each one it waits for has merged, or before that from a local branch that holds the commits of each.
- Open a waiting one's pull request after theirs have merged and the default branch is merged into its branch. Push and open pull requests only as the instructions in force allow.
- The review of its whole change reads from its merge base with the branch it was built on while any sub-plan it waits for is unmerged. Once all of them have merged, bring the local default branch up to the remote's tip, have it merged into the sub-plan's branch, and let the review read with no base.
