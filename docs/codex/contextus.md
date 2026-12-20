<!-- #region row -->
| **contextus** | discussion before a plan, repository and web research with each claim checked | Claude Code's catalog of web sources |
<!-- #endregion row -->

<!-- #region section -->
`$contextus:discussion` settles the scope of deep work with you before planning. It follows the point kinds and agreement form of Claude Code and asks up to five questions at a time. It shows a line for your ok. Type that line as shown. A change to the agreement after your ok needs a new one.

`$contextus:deep-dive` takes 3 to 12 questions for a plan. Give each repository question its file paths. For a public question, set `lane` to `"web"` and omit paths. Keep repository content out of web questions. Only the web researcher uses hosted live search. It works in an empty, read-only directory without a shell.

Each question starts a conversation that returns up to eight claims. A separate conversation checks each claim against the cited lines or page. To support a claim from a web page, the verifier must open the cited URL in its own turn and give a verdict based on that page. If the page cannot be read, three separate conversations search for evidence. Two matching votes decide the outcome. Without a majority the claim remains unverified. A quoted or heading-prefixed evidence label invalidates a page verdict or search vote.

Before reusing a dive, Contextus checks which shipped models are available. When a default falls back to the session's model, the research ID and stage records use that model and effort. The report and research file say web research was requested until a worker records a search or page open. They then say it was used.

The research writer checks coverage in each lane. One round of up to four follow-up questions stays within the original lanes. The result is `research/<digest>.md` in the plan's directory. Check the accuracy of the sources before relying on their claims. If a stage may have started and returned no answer, the dive stops and blocks a restart. `$contextus:dive-report` names the stage.
If you close the connection without a newline after the last request, Contextus may start it after input closes, so end each request with a newline and wait for its response before closing the connection.

<!-- #endregion section -->
