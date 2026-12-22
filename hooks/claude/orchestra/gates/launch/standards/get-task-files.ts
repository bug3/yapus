import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { readPlanRows, toPlanId } from '../../../../shared/plans/read-plan-rows.ts';
import { toAgentType } from '../../../../shared/to-agent-type.ts';

export interface Task {
  readonly agentType: string;
  readonly description: string;
  readonly prompt: string;
  // The root of the session's project, an absolute path.
  readonly projectDir: string;
  // The file types a name without a folder is a file by, such as ts.
  readonly fileTypes: ReadonlySet<string>;
}

const FINISHER = toAgentType('finisher');
const PLAN_FILE = 'plan.md';
// A slice's id in the description or the prompt, as S3 or S7b; SP2 is none.
const SLICE = /\bS\d\w*/u;
// The own files of yapus, such as a plan or its evidence.
const STORE = '.yapus';
const REPOSITORY = '.git';

// A label such as `Goal:` or `Files you may change (all under ~/x.y):`.
const LABEL = '\\**[A-Z](?:[^\\n.:()]|\\([^\\n()]{0,80}\\)){0,60}:\\**(?=\\s|$)';
// A label with its text on the same line.
const FIELD = new RegExp(`^${ LABEL }[ \\t]*\\S`, 'u');
// Where a part of the prompt ends: at an empty line, and before a list item or
// a label.
const PART_BORDER = new RegExp(
  `\\n\\s*\\n|\\n(?=\\s*(?:[-*+]|\\d+[.)])\\s)|\\n(?=${ LABEL })`,
  'u',
);
// A list item, or an indented part that goes on with one.
const LIST_ITEM = /^(?:[-*+]|\d+[.)])?\s/u;
const TITLE = /^#+\s.*$/u;
const COLON_END = /:\W*$/u;
const CHANGE = '(?:change|edit|write|create|touch|modify)';
// What says which files the task may change.
const SCOPE = new RegExp(
  `\\b(?:may(?: only)? ${ CHANGE }|files? to ${ CHANGE }`
  + `|${ CHANGE } (?:only|(?:any|no)thing (?:but|except|outside)))\\b`,
  'iu',
);
// A word of the prompt: a code span without a space, else a run of the
// characters a path is written in, a group of braces with its commas included.
const WORD = /`([^`\s]+)`|((?:\{[^{}\s"'`]*\}|[^\s`'"(){},;|])+)/gu;
// The brackets of a Markdown link and the end of a sentence.
const WORD_EDGE = /^\[+|[\].!?]+$/gu;
const FILE_TYPE = /\.([a-z][a-z\d]*)$/iu;
const BRACES = /^(.*?)\{([^{}]*)\}(.*)$/u;
const BRACE = '{';
// The most groups of braces a path is read with, so that a path of many
// cannot hold up the launch.
const MAX_BRACES = 4;

// The files the task names, each from the root of its repository, a glob as it
// is written. For a finisher they are the files cell of its slice's row, in the
// first plan its prompt names that holds the row. For a builder, and for a
// finisher whose row cannot be read, they are the paths of the parts of the
// prompt that say what may be changed or written, or every path of the prompt
// when no such part names one. A file such a part forbids to change counts too:
// a rule too many costs less than one left out. A file under .yapus/ or in no
// repository is left out. Reads the plan and asks for paths on the disk.
export function getTaskFiles(task: Task): string[] {
  const paths = readSliceFiles(task) ?? getPromptPaths(task);
  const files = paths.map((path) => getRepositoryPath(path, task.projectDir))
    .filter((path) => path !== undefined)
    .filter((path) => path !== '' && !path.split('/').includes(STORE));

  return [...new Set(files)];
}

// The paths of the slice's row, or undefined when the task is no finisher's or
// its row cannot be read.
function readSliceFiles({
  agentType, description, prompt, projectDir,
}: Task): string[] | undefined {
  const id = toPlanId((SLICE.exec(description) ?? SLICE.exec(prompt))?.[0] ?? '');

  if (agentType !== FINISHER || id === undefined) {
    return undefined;
  }

  const plans = new Set(getWords(prompt).flatMap(expandPath)
    .filter((path) => basename(path) === PLAN_FILE)
    .map((path) => resolve(projectDir, path)));

  for (const plan of plans) {
    const read = readPlanRows(readText(plan));
    const row = read.kind === 'none' ? undefined : read.rows.find((known) => known.id === id);

    if (row?.written !== undefined) {
      return row.written.flatMap(expandPath);
    }
  }

  return undefined;
}

// An unreadable plan reads as one without rows.
function readText(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

function getPromptPaths(task: Task): string[] {
  const scoped = getPaths(getScope(task.prompt), task);

  return scoped.length > 0 ? scoped : getPaths(task.prompt, task);
}

// The parts of the prompt that say what may be changed, each with the list below
// it, and with the paragraph between them when it is a heading or ends in a
// colon.
function getScope(prompt: string): string {
  let below: 'any' | 'items' | 'none' = 'none';

  return prompt.trim().split(PART_BORDER).filter((part) => {
    const isSaid = SCOPE.test(part);
    const isBelow = LIST_ITEM.test(part)
      ? below !== 'none'
      : below === 'any' && !FIELD.test(part);

    if (isSaid && (COLON_END.test(part) || TITLE.test(part))) {
      below = 'any';
    } else {
      below = isSaid || isBelow ? 'items' : 'none';
    }

    return isSaid || isBelow;
  }).join('\n');
}

function getPaths(text: string, { projectDir, fileTypes }: Task): string[] {
  return getWords(text).flatMap(expandPath)
    .filter((path) => isPath(path, projectDir, fileTypes));
}

function getWords(text: string): string[] {
  return [...text.matchAll(WORD)]
    .map(([, span, word]) => (span ?? word ?? '').replace(WORD_EDGE, ''));
}

// The file type a name or a glob ends in, or undefined when it ends in none.
export function getFileType(path: string): string | undefined {
  return FILE_TYPE.exec(path)?.[1];
}

// The path without the line a colon names after it, expanded.
function expandPath(written: string): string[] {
  const [path = ''] = written.split(':');

  return path.split(BRACE).length - 1 > MAX_BRACES ? [] : expandBraces(path);
}

// The path once for each choice of its braces.
export function expandBraces(path: string): string[] {
  const [, head = '', choices, tail = ''] = BRACES.exec(path) ?? [];

  return choices === undefined
    ? [path]
    : choices.split(',').flatMap((choice) => expandBraces(`${ head }${ choice }${ tail }`));
}

// Whether a word is a path: it holds a slash and ends in a file type or a
// slash, holds a star or is there on the disk, or it is a name that ends in one
// of the file types or is there. `and/or` and `JSON.parse` are none.
function isPath(word: string, projectDir: string, fileTypes: ReadonlySet<string>): boolean {
  const type = getFileType(word);
  const isKnown = word.includes('/')
    ? type !== undefined || word.endsWith('/') || word.includes('*')
    : type !== undefined && fileTypes.has(type);

  return isKnown || ((type !== undefined || word.includes('/'))
    && existsSync(resolve(projectDir, word)));
}

// The path from the project's root, or for one outside of it from the nearest
// folder above that holds a .git; undefined when there is none. The slash that
// ends a folder stays.
function getRepositoryPath(path: string, projectDir: string): string | undefined {
  const absolute = resolve(projectDir, path);
  const inProject = relative(projectDir, absolute);
  const isOutside = inProject === '..' || inProject.startsWith('../');
  const root = isOutside ? findRepository(dirname(absolute)) : projectDir;

  return root === undefined
    ? undefined
    : `${ relative(root, absolute) }${ path.endsWith('/') ? '/' : '' }`;
}

function findRepository(folder: string): string | undefined {
  if (existsSync(join(folder, REPOSITORY))) {
    return folder;
  }

  const parent = dirname(folder);

  return parent === folder ? undefined : findRepository(parent);
}
