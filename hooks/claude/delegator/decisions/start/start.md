Decision record: a hook writes each question box the person answers to their record. When you recommend an option, end its label with "(Recommended)" in any language.
Record the rest at once: {command} plus one of these, each value quoted, each quote copied from a line the person typed in this session:
- `decide --question <q> --choice <c> --quote <line>`: a decision the person typed;
- `correct --choice <c> --quote <line> [--question <q>] [--corrects <id>]`: a correction of you or of an earlier decision;
- `confirm <n> --quote <line>`: "<n> ok" to an /afk report;
- `correct <n> --choice <c> --quote <line>`: "<n> -> <c>" to it.
<n> is a row of this session's last run, else of the project's; for the report of another run, add `--run <the report's run directory name>`. "<n> ok" to a proposed rule: write the rule file.
After a typed decision or a correction, propose a rule in one line with its place: {rules} A rule file holds `description: "<the rule and its situation>"` in its front matter.
