import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { getFirstLine } from '../../../../../shared/get-first-line.ts';
import type { Target } from '../../../settings/get-target.ts';
import { getRunWorkRoot, readRunIndex } from '../../run-index/read-run-index.ts';
import { getGit } from '../../undo/get-git.ts';
import { undoRun } from '../../undo/undo-run.ts';
import type { Outcome } from '../get-outcome.ts';
import type { Word } from '../parse-handover.ts';
import { endRun } from './end-run.ts';
import { findRunDirectory, type FoundRunDirectory } from './find-run-directory.ts';
import { formatUndone } from './format-undone.ts';

// The run directory found, with the work root its run index entry gives and
// whether that is another work tree than the project root's.
type FoundRun = Extract<FoundRunDirectory, { kind: 'found' }> & {
  readonly workRoot: string;
  readonly isOtherTree: boolean;
};

// What an undo prints of the run it ended first: the report's head before
// its own lines, and a note before a refusal.
interface Ending {
  readonly head: string;
  readonly note: string;
}

export interface WordRequest {
  readonly target: Target;
  readonly projectRoot: string;
  readonly word: Word;
  // The text after the word, trimmed.
  readonly rest: string;
  // The environment the report of the run that ends reads the default
  // branches with.
  readonly env: NodeJS.ProcessEnv;
  // The ISO time the command runs at.
  readonly time: string;
}

// What /afk off and /afk undo print. off ends the session's active run and
// prints the head of its report; undo [<run directory name>] finds the named
// run, or the newest with no name, ends the session's active run as off does
// and then undoes the run it found in the run's work root. A name no run has,
// or a work root of another work tree whose folder is gone or no longer the
// top of a work tree, ends nothing.
export function getWordOutcome(request: WordRequest): Outcome {
  switch (request.word) {
    case 'off':
      return request.rest === ''
        ? getOffOutcome(request)
        : fail('/afk off takes no text; type /afk off alone');
    case 'undo':
      return getUndoOutcome(request);
  }
}

function getOffOutcome(request: WordRequest): Outcome {
  const { target, time, env } = request;
  const ended = endRun(target, { time, endReason: 'off', env });

  switch (ended.kind) {
    case 'none':
      return fail('this session has no active /afk run to end');
    case 'invalid':
      return fail(`${ ended.path } is not an afk run state; remove it, then type /afk off again`);
    case 'ended':
      return { kind: 'text', text: ended.head };
    case 'unreported':
      return fail(getUnreported(ended.runName, ended.cause));
  }
}

function getUndoOutcome(request: WordRequest): Outcome {
  const { target, projectRoot, env, time } = request;
  const name = request.rest === '' ? undefined : request.rest;
  const directory = findRunDirectory(target.dataDir, projectRoot, name);

  if (directory.kind === 'failure') {
    return directory;
  }

  const workRoot = getRunWorkRoot(readRunIndex(target.dataDir), directory.runDirectory);
  const isOtherTree = workRoot !== resolve(projectRoot);

  if (isOtherTree && !isWorkTreeTop(workRoot)) {
    return fail(`the work tree ${ workRoot } of the run ${ directory.name } is gone; `
      + `bring it back with git worktree prune, then git worktree add ${ workRoot } <branch>, `
      + 'then type /afk undo again');
  }

  const found = { ...directory, workRoot, isOtherTree };
  const ended = endRun(target, { time, endReason: 'off', env });

  switch (ended.kind) {
    case 'invalid':
      return fail(`${ ended.path } is not an afk run state; remove it, then type /afk undo again`);
    case 'unreported':
      return fail(getUnreported(ended.runName, ended.cause));
    case 'none':
      return undo(request, found, { head: '', note: '' });
    case 'ended':
      return undo(request, found, {
        head: `${ ended.head }\n`,
        note: `the run ${ ended.runName } is off; `,
      });
  }
}

// What the undo of the run directory prints, after the head of the report
// of the run the undo ended, or why it did not undo, after a note that it
// ended that run. The undo text names the work tree when it is another.
function undo(request: WordRequest, found: FoundRun, ending: Ending): Outcome {
  const { target, time } = request;
  const { runDirectory, workRoot } = found;
  const workTree = found.isOtherTree ? workRoot : undefined;

  try {
    const outcome = undoRun({ ...target, projectRoot: workRoot, runDirectory, time });

    return outcome.kind === 'refused'
      ? fail(`${ ending.note }${ outcome.reason }`)
      : { kind: 'text', text: `${ ending.head }${ formatUndone(found.name, outcome, workTree) }` };
  } catch (error) {
    return fail(`${ ending.note }the undo of ${ found.name } stopped: ${ getFirstLine(error) }`);
  }
}

// Whether the folder is the top of a work tree; git in a folder that is not,
// such as one left empty under the main checkout, would work in the
// repository above it.
function isWorkTreeTop(folder: string): boolean {
  try {
    return realpathSync(getGit(folder).run(['rev-parse', '--show-toplevel']))
      === realpathSync(folder);
  } catch {
    return false;
  }
}

function getUnreported(runName: string, cause: string): string {
  return `the run ${ runName } is off, but its report cannot be written: ${ cause }`;
}

function fail(detail: string): Outcome {
  return { kind: 'failure', detail };
}
