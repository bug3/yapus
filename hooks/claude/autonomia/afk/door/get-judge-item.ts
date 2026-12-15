import { basename, dirname, join, resolve } from 'node:path';
import { toAgentType } from '../../../shared/to-agent-type.ts';
import { toFullRealPath } from '../guard/bash/resolve-path-word.ts';
import { RUN_FILES } from '../../../shared/afk/state/get-run-directory.ts';
import type { DoorCall } from './parse-door-call.ts';

// The reviewer that judges a finish item, and the diff file `record judge`
// writes for it under the run's judge/.
const REVIEWER = toAgentType('diff-reviewer');
const READ = 'Read';
const READ_PATH = 'file_path';
const JUDGE_FILE = /^(F[1-9]\d*)\.diff$/u;

// The finish item whose diff file the call reads, when it is a Read by
// the diff reviewer of judge/F<n>.diff in the run directory; else
// undefined. Both sides are compared through their links, so a run
// directory under a linked directory such as /tmp still matches.
export function getJudgeItem(call: DoorCall, runDirectory: string): string | undefined {
  const path = call.input[READ_PATH];

  if (call.tool !== READ || call.agentType !== REVIEWER || typeof path !== 'string') {
    return undefined;
  }

  const read = toFullRealPath(resolve(call.cwd ?? runDirectory, path));
  const match = JUDGE_FILE.exec(basename(read));

  return match !== null && dirname(read) === toFullRealPath(join(runDirectory, RUN_FILES.judge))
    ? match[1]
    : undefined;
}
