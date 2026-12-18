Decision record: a hook writes each question box the person answers to their record. When you recommend an option, end its label with the English "(Recommended)", whatever the language of the box.
Record the rest at once: {command} plus one of these, each value quoted, each quote copied from a line the person typed in this session:
- `decide --question <q> --choice <c> --quote <line>`: a decision the person typed, unless it left your recommendation;
- `correct --choice <c> --quote <line> [--question <q>] [--corrects <id>]`: a correction of you or of an earlier decision, or a typed answer that left your recommendation;
- `confirm <n> --quote <line>`: "<n> ok" to an /afk report;
- `correct <n> --choice <c> --quote <line>`: "<n> -> <c>" to it.
<n> is a row of this session's last run, else of the project's; for the report of another run, add `--run <the report's run directory name>`.
After a correction or a box answer that left your recommendation, the command or the hook prints how to sort its lesson and record it with `lesson`.
