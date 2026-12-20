import { basename, dirname, join, resolve } from 'node:path';
import { toAgentType } from '../../../shared/to-agent-type.ts';
import { toFullRealPath } from '../guard/bash/resolve-path-word.ts';
import { RUN_FILES } from '../../../../shared/afk/get-run-directory.ts';
import { isJudgeId } from '../record/judge/judge-ids.ts';
import type { DoorCall } from './parse-door-call.ts';

// The reviewer that judges a review of the run, and the diff file written
// for it under the run's judge/, named for its judge id.
const REVIEWER = toAgentType('diff-reviewer');
const READ = 'Read';
const READ_PATH = 'file_path';
const JUDGE_FILE = /^(.+)\.diff$/u;

// The judge id whose diff file the call reads, when it is a Read by the
// diff reviewer of judge/<id>.diff in the run directory; else undefined.
// Both sides are compared through their links, so a run directory under a
// linked directory such as /tmp still matches.
export function getJudgeItem(call: DoorCall, runDirectory: string): string | undefined {
  const path = call.input[READ_PATH];

  if (call.tool !== READ || call.agentType !== REVIEWER || typeof path !== 'string') {
    return undefined;
  }

  const read = toFullRealPath(resolve(call.cwd ?? runDirectory, path));
  const id = JUDGE_FILE.exec(basename(read))?.[1];

  return id !== undefined && isJudgeId(id)
    && dirname(read) === toFullRealPath(join(runDirectory, RUN_FILES.judge))
    ? id
    : undefined;
}
