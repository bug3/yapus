Launch both in one message, the `orchestra:bug-hunter` as the first. Give `orchestra:codex` the description `[deep] bug hunt 2`, with a sub-plan's id after `[deep]` as for the first, and this brief:

use: bug-hunt
Read the change {range} of this repository with git, and the code around it, each file as the range's last commit holds it (`git show <commit>:<file>`), since the checkout may stand on another commit. Which honest sequence of steps a user takes does this change leave half way, lose data in or answer wrongly? Follow each through the code to the line that breaks it, and name only what you traced. In answer give a JSON list alone, each finding with file, line, summary, failure_scenario and severity, one of important, nit or pre_existing; [] when there is none.

When it returns, copy the file its `answer:` line names to `2.json` beside the first findings file. When it returns anything but DONE with a JSON list, launch a second `orchestra:bug-hunter` on the same range in its place. Judge and repair the first list that comes without waiting for the other.
