import { lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, normalize, relative } from 'node:path';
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

  const { agentType, filePath, cwd } = parsed.call;

  if (agentType !== WRITER_TYPE) {
    return ALLOW;
  }

  // A session that moved into a worktree below the project's root writes the
  // research file under its working directory, so either may be the root.
  const reasons = [input.projectRoot, cwd].map((root) => getRefusal(root, filePath));

  if (reasons.includes(undefined)) {
    return ALLOW;
  }

  // A file that stands at the path under one root says more than the form
  // the path misses under the other.
  return {
    kind: 'deny',
    reason: reasons.includes(ALREADY_STANDS) ? ALREADY_STANDS : OUTSIDE_FORM,
  };
}

// Why the research writer may not write filePath, or undefined when it may:
// the path is a research file directly in a plan's directory under
// projectRoot, no directory between the root and the file is a link, and
// nothing stands at the path yet, a link included. A path the file system
// cannot judge, such as one through a link that leads nowhere, a looping link
// or a file, is refused.
export function getRefusal(projectRoot: string | undefined, filePath: string): string | undefined {
  if (projectRoot === undefined || !isResearchPath(projectRoot, filePath)) {
    return OUTSIDE_FORM;
  }

  try {
    if (!isReachedAsNamed(projectRoot, filePath)) {
      return OUTSIDE_FORM;
    }

    return lstatSync(filePath, { throwIfNoEntry: false }) === undefined
      ? undefined
      : ALREADY_STANDS;
  } catch {
    return OUTSIDE_FORM;
  }
}

// A path with a `.` or `..` segment or a doubled separator is refused, so
// the file checked on disk is the one the plan's form names as text.
function isResearchPath(projectRoot: string, filePath: string): boolean {
  if (!isAbsolute(projectRoot) || normalize(filePath) !== filePath) {
    return false;
  }

  return RESEARCH_FILE.test(getPlanFile(projectRoot, filePath)?.file ?? '');
}

// Whether the file's directory lies where its path names it below the
// project's root, which may itself be reached through a link: a link at
// .yapus, plans, the month or the topic would send the write elsewhere. The
// deepest entry on disk is compared, since the month or the topic may not be
// made yet. Throws where the file system cannot resolve the root or the
// path.
function isReachedAsNamed(projectRoot: string, filePath: string): boolean {
  const entry = findDeepestEntry(dirname(filePath));

  return realpathSync(entry) === join(realpathSync(projectRoot), relative(projectRoot, entry));
}

// The path itself when an entry stands there, a link included, or else its
// deepest parent that stands; the file system's root always stands.
function findDeepestEntry(path: string): string {
  const parent = dirname(path);

  return lstatSync(path, { throwIfNoEntry: false }) !== undefined || parent === path
    ? path
    : findDeepestEntry(parent);
}
