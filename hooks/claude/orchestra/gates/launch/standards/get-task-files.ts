import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { readPlanRows, toPlanId } from '../../../../shared/plans/read-plan-rows.ts';
import { toAgentType } from '../../../../shared/to-agent-type.ts';
import { expandBraces } from './expand-braces.ts';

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

const CHANGE = '(?:change|create|edit|modify|touch|write)';
const BULLET = '(?:[-*+]|\\d+[.)])[ \\t]+';
// The line that says which files the task may change, as a heading, an item, a
// label or an order, numbered or in bold too: `## Files you may change`, `Files
// to create:`, `Change only a.ts`. Its groups are the marks of a heading, the
// indentation and the bullet.
const SAID = new RegExp(
  '^(#*)([ \\t]*)(?:([-*+]|\\d+[.)])[ \\t]+)?(?:[>*_\\d.)-][ \\t]*)*(?:constraints: )?'
  + `(?:files? to|(?:files? )?you may(?: only)?|(?=${ CHANGE } only\\b)) ?${ CHANGE }\\b`,
  'gimu',
);
// An item of a list with the indented lines below it.
const ITEM = new RegExp(`^[ \\t]*${ BULLET }.*(?:\\n[ \\t]+\\S.*)*`, 'gmu');
// The rest of a line from the first sentence that forbids something, such as `Do
// not touch b.ts`.
const FORBIDDEN = new RegExp(
  `(?:^[ \\t]*(?:${ BULLET })?|[.;!?][ \\t]+)[*_]*(?:do not|don't|never|no other)\\b.*`,
  'gimu',
);
// Where the block of such a line ends: at a line that opens with a label, and
// when it is no heading at a heading and at an empty line with no item or
// indented line behind it.
const NEXT_LABEL = '\\n(?=[*_]*[A-Z][^\\n.:]{0,60}:(?:\\s|[*_]))';
const NO_ITEM = `\\n#|\\n[ \\t]*\\n(?!\\s*${ BULLET }|[ \\t]+\\S)`;

// A word of the prompt: a code span without a space, else a run of the
// characters a path is written in, a group of braces with its commas included.
const WORD = /`([^`\s]+)`|((?:\{[^{}\s"'`]*\}|[^\s`'"(){},;|])+)/gu;
// The brackets of a Markdown link, the stars of bold text and the marks that end
// a sentence or a label; the stars of `**/a/**` stay.
const WORD_EDGE = /^(?:\[|\*\*(?!\/))+|(?:[\].:!?]|(?<!\/)\*\*)+$/gu;
const FILE_TYPE = /\.([a-z][a-z\d]*)$/iu;
// A worktree Claude Code makes inside the project.
const OWN_WORKTREE = /^\.claude\/worktrees\/[^/]+\//u;
const HOME = /^~(?=\/)/u;

// The files the task names, each from the root of its repository, a glob as it
// is written. For a finisher they are the files cell of its slice's row, in the
// first plan its prompt names that holds the row. For a builder, and for a
// finisher whose row cannot be read, they are the paths of the blocks that say
// which files it may change (getScope), or every path of the prompt when none
// names one. A file under .yapus/ or in no repository is left out. Reads the
// plan and asks for paths on the disk.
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
  const scoped = [...task.prompt.matchAll(SAID)]
    .flatMap((said) => getPaths(getScope(task.prompt, said), task));

  return scoped.length > 0 ? scoped : getPaths(task.prompt, task);
}

// The block of a line that says which files the task may change, without what it
// forbids: the rest of that line and the list below it, or the whole block when
// it holds no list.
function getScope(prompt: string, said: RegExpExecArray): string {
  const [match, { length: level } = '', { length: depth } = '', bullet] = said;
  const [block = ''] = prompt.slice(said.index + match.length)
    .split(getBlockEnd(level, depth, bullet), 1);
  const allowed = block.replaceAll(FORBIDDEN, '');
  const [line = ''] = allowed.split('\n', 1);
  const items = allowed.match(ITEM);

  return items === null ? allowed : [line, ...items].join('\n');
}

// A heading's block is its section with the deeper headings; an item's ends at
// the next item of its list too, numbered as it is or not.
function getBlockEnd(level: number, depth: number, bullet: string | undefined): RegExp {
  const mark = level > 0 ? `\\n#{1,${ String(level) }}\\s` : NO_ITEM;
  const kind = /\d/u.test(bullet ?? '') ? '\\d+[.)]' : '[-*+]';
  const sibling = level > 0 || bullet === undefined
    ? ''
    : `|\\n[ \\t]{0,${ String(depth) }}${ kind }[ \\t]`;

  return new RegExp(`${ mark }${ sibling }|${ NEXT_LABEL }`, 'u');
}

function getPaths(text: string, { projectDir, fileTypes }: Task): string[] {
  return getWords(text).flatMap(expandPath)
    .filter((path) => isPath(path, projectDir, fileTypes));
}

function getWords(text: string): string[] {
  return [...text.matchAll(WORD)]
    .map(([, span, word]) => span ?? (word ?? '').replace(WORD_EDGE, ''));
}

// The file type a name or a glob ends in, or undefined when it ends in none.
export function getFileType(path: string): string | undefined {
  return FILE_TYPE.exec(path)?.[1];
}

// The path without the line a colon names after it, expanded.
function expandPath(written: string): string[] {
  const [path = ''] = written.split(':');

  return expandBraces(path.replace(HOME, () => homedir()));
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

// The path from the project's root, or from the root of a worktree Claude Code
// made in it; for one outside the project from the nearest folder above that
// holds a .git, or undefined when there is none. The slash that ends a folder
// stays.
function getRepositoryPath(path: string, projectDir: string): string | undefined {
  const absolute = resolve(projectDir, path);
  const inProject = relative(projectDir, absolute);
  const isOutside = inProject === '..' || inProject.startsWith('../');
  const root = isOutside ? findRepository(dirname(absolute)) : projectDir;

  return root === undefined
    ? undefined
    : `${ relative(root, absolute).replace(OWN_WORKTREE, '') }${ path.endsWith('/') ? '/' : '' }`;
}

function findRepository(folder: string): string | undefined {
  if (existsSync(join(folder, REPOSITORY))) {
    return folder;
  }

  const parent = dirname(folder);

  return parent === folder ? undefined : findRepository(parent);
}
