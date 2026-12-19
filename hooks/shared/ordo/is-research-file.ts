import { isAbsolute, relative, sep } from 'node:path';
import { getPlansDirectory } from '../plan-link/get-plans-directory.ts';
import { isMonthName } from '../sessions/is-month-name.ts';
import { isTopicName } from '../sessions/is-topic-name.ts';

// The name the deep-dive workflow gives its research file in a plan's
// research folder, as the research gate fixes it
// (hooks/claude/orchestra/gates/research/get-verdict.ts): the digest is 8
// lowercase hex digits.
const RESEARCH_FILE = /^[0-9a-f]{8}\.md$/u;
const RESEARCH_FOLDER = 'research';

// Whether the absolute filePath is a research file of a topic plan in the
// project's own plan store, <projectRoot>/.yapus/plans/<month>/<topic>/
// research/<digest>.md; a store nested in another folder of the project is
// none. The paths are compared as text.
export function isResearchFile(filePath: string, projectRoot: string): boolean {
  if (!isAbsolute(filePath) || !isAbsolute(projectRoot)) {
    return false;
  }

  const names = relative(getPlansDirectory(projectRoot), filePath).split(sep);
  const [month, topic, folder, name] = names;

  return names.length === 4
    && month !== undefined && isMonthName(month)
    && topic !== undefined && isTopicName(topic)
    && folder === RESEARCH_FOLDER
    && name !== undefined && RESEARCH_FILE.test(name);
}
