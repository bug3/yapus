import { statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { getRecordDirectory } from '../../../shared/decisions/store/get-record-directory.ts';
import { parseHandover } from '../../../../shared/afk/parse-handover.ts';
import { endWait } from './end-wait.ts';
import { getGitRefusal } from './get-git-refusal.ts';
import { getWorkRoot } from './get-work-root.ts';
import { parseSubmit } from './parse-submit.ts';
import { type PromptFile, writePromptFile } from './write-prompt-file.ts';
import {
  NO_STATE_DIRECTORY,
  SET_STATE_DIRECTORY,
} from '../../../../shared/state/resolve-state-directory.ts';

export interface Input {
  readonly stdinText: string;
  // CLAUDE_PLUGIN_DATA, where the prompt file goes, so the skill's shell line,
  // which gets the same directory, reads it whatever its environment says.
  readonly pluginDataDir: string | undefined;
  // The state directory the marker in CLAUDE_PLUGIN_DATA names, else the one
  // taken from CLAUDE_PLUGIN_DATA.
  readonly dataDir: string | undefined;
  // CLAUDE_PROJECT_DIR, the directory the session was opened in, which the
  // skill's shell line does not get.
  readonly projectRoot: string | undefined;
  readonly env: NodeJS.ProcessEnv;
  readonly time: string;
}

// block keeps the prompt from the model and shows the person why.
export type Outcome =
  | { readonly kind: 'silence' }
  | { readonly kind: 'block'; readonly detail: string }
  | { readonly kind: 'failure'; readonly detail: string };

// A run in plan mode would wait on the plan approval dialog, which no hook
// answers.
const PLAN_MODE = 'plan';
const NOT_RUN = '/afk cannot run';

// For a typed /afk prompt, writes the prompt as typed to the session's prompt
// file in the plugin's data directory with the person's decision record
// directory and, for a start whose work root is not the project root, that
// work root, for the skill's shell line to read, or blocks it with the
// reason. A start is refused in plan
// mode, outside a git work tree and while a merge, rebase, cherry-pick,
// revert or bisect is in progress in its work root; off and undo are not
// starts and run no git. Every other prompt ends the wait of the session's
// active run as endWait does and is silence, or a failure endWait names.
export function getOutcome(input: Input): Outcome {
  const parsed = parseSubmit(input.stdinText);

  if (parsed.kind === 'failure') {
    return { kind: 'failure', detail: `${ parsed.reason }; an /afk prompt would not be read` };
  }

  const { sessionId, prompt, permissionMode, cwd } = parsed.submit;
  const handover = parseHandover(prompt);

  const { dataDir, pluginDataDir, projectRoot } = input;

  if (handover === undefined) {
    const ended = endWait(dataDir, { sessionId, prompt, time: input.time });

    return ended.kind === 'failure' ? ended : { kind: 'silence' };
  }

  if (handover.kind !== 'word' && permissionMode === PLAN_MODE) {
    return block('/afk does not start in plan mode, where the run would wait on the plan '
      + 'approval; leave plan mode with shift+tab, then type /afk again');
  }

  if (projectRoot === undefined || !isDirectory(projectRoot)) {
    return block(`CLAUDE_PROJECT_DIR is not an absolute directory; ${ NOT_RUN }`);
  }

  const isStart = handover.kind !== 'word';
  const workRoot = isStart ? getWorkRoot(cwd, projectRoot, input.env) : projectRoot;
  const refusal = isStart ? getGitRefusal(workRoot, input.env) : undefined;

  if (refusal !== undefined) {
    return block(refusal);
  }

  if (dataDir === undefined || dataDir === '' || pluginDataDir === undefined) {
    return block(`${ NO_STATE_DIRECTORY }; ${ NOT_RUN }; ${ SET_STATE_DIRECTORY }`);
  }

  return write(pluginDataDir, sessionId, {
    time: input.time,
    prompt,
    projectRoot,
    ...workRoot === projectRoot ? {} : { workRoot },
    recordDirectory: getRecordDirectory(input.env),
  });
}

function write(pluginDataDir: string, sessionId: string, file: PromptFile): Outcome {
  try {
    writePromptFile(pluginDataDir, sessionId, file);
  } catch (error) {
    const cause = getFirstLine(error);

    return block(`cannot write the prompt file in ${ pluginDataDir }: ${ cause }; ${ NOT_RUN }`);
  }

  return { kind: 'silence' };
}

// An existing absolute directory only, so a relative root never resolves
// against the hook's working directory.
function isDirectory(path: string): boolean {
  return isAbsolute(path) && statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
}

function block(detail: string): Outcome {
  return { kind: 'block', detail };
}
