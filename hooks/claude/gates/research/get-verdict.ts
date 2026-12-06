import { lstatSync } from 'node:fs';
import { isAbsolute, normalize } from 'node:path';
import { getPlanFile } from '../../delegator/link/get-plan-file.ts';
import { parseCall } from './parse-call.ts';

export interface Input {
  readonly stdinText: string;
  // CLAUDE_PROJECT_DIR, the directory the session was opened in.
  readonly projectRoot: string | undefined;
}

export type Verdict =
  | { readonly kind: 'allow' }
  | { readonly kind: 'deny'; readonly reason: string }
  | { readonly kind: 'failure'; readonly detail: string };

// The agent type the deep-dive workflow writes its research file as, the one
// type the gate judges.
export const WRITER_TYPE = 'delegator:research-writer';

// The name of a research file directly in a plan's directory: the digest is
// 8 lowercase hex digits.
const RESEARCH_FILE = /^research_[0-9a-f]{8}\.md$/u;

const OUTSIDE_FORM = 'the research-writer writes only '
  + '`.yapus/plans/<YYYY-MM>/<topic>/research_<digest>.md` under the project\'s root: '
  + 'this write is refused; return that the file was not written';
const ALREADY_STANDS = 'a file already stands at this path, and the research-writer writes '
  + 'only a new research file: this write is refused; return that the file was not written';

const ALLOW: Verdict = { kind: 'allow' };

// Whether the Write call in stdin may write. Only a call of the research
// writer is judged; every other call is allowed. A call that cannot be read
// is a failure. Writes no file.
export function getVerdict(input: Input): Verdict {
  const parsed = parseCall(input.stdinText);

  if (parsed.kind === 'failure') {
    return {
      kind: 'failure',
      detail: `cannot read the tool call (${ parsed.reason }); the write is not judged`,
    };
  }

  const { agentType, filePath } = parsed.call;

  if (agentType !== WRITER_TYPE) {
    return ALLOW;
  }

  const reason = getRefusal(input.projectRoot, filePath);

  return reason === undefined ? ALLOW : { kind: 'deny', reason };
}

// Why the research writer may not write filePath, or undefined when it may:
// the path is a research file directly in a plan's directory under
// projectRoot, and nothing stands there yet, a link included. Throws on an
// error of the file system other than a missing entry.
export function getRefusal(projectRoot: string | undefined, filePath: string): string | undefined {
  if (!isResearchPath(projectRoot, filePath)) {
    return OUTSIDE_FORM;
  }

  return lstatSync(filePath, { throwIfNoEntry: false }) === undefined ? undefined : ALREADY_STANDS;
}

// A path with a `.` or `..` segment or a doubled separator is refused, so
// the file checked on disk is the one the plan's form names as text.
function isResearchPath(projectRoot: string | undefined, filePath: string): boolean {
  if (projectRoot === undefined || !isAbsolute(projectRoot) || normalize(filePath) !== filePath) {
    return false;
  }

  return RESEARCH_FILE.test(getPlanFile(projectRoot, filePath)?.file ?? '');
}
