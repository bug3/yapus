Project memory is in .yapus/memory: work <n> (open items), rules <n>, reference <n>. Read a directory's index with Bash, grep "^description:" .yapus/memory/<directory>/*.md, when the person asks what is open or a task meets one of them; Grep and grep -r skip these git-ignored files; use `command grep -r`.
Rules for a situation; read the file when its situation comes up:
rules/<name>.md: <description>
Rules for every project, in <path>; read the file when its situation comes up:
<name>.md: <description>
When a line misstates the code, follow the code and repair the line; rules stand as set. When a lesson changes a rule of the same situation, rewrite that rule's file. When a work item is finished, move what it settled out first, a lesson already found to its one place and the rest to reference/, and delete its entry after, since a deleted file cannot be restored.
work/<name>.md: not changed for <n> days
MEMORY.md: <n> lines, over <limit>
MEMORY.md line <n>: <target> is not in the auto memory directory
Tidy these when the task allows: ask the person about a work item that may be finished, and sort what MEMORY.md holds beyond every session's need; an edit to an open entry restarts its count.
and <n> more
<path>: <n> rules cut from this list by their group's share; read them all with grep "^description:" '<path>'*.md, then merge or shorten rules until none is cut, and remove one only with the person's ok.
<n> rule descriptions pass <limit> characters, the longest in <path>; shorten each to its situation and action, and move the rest into its file's body.
