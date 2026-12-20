import { randomUUID } from 'node:crypto';
import {
  constants, copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync,
  statSync, writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { harnessHomes } from '../../shared/store/layout/harness-homes.ts';
import { decisionsDirectory, userData } from '../../shared/store/layout/machine-store.ts';

// The flag of install and doctor that grants the store roots.
export const FLAG = '--writable-roots';

// The lines that hold the grant in the Codex config; deleting them, both
// included, takes the grant out.
export const BEGIN = '# yapus store roots: begin';

export const END = '# yapus store roots: end';

// The table of the sandbox's writable roots, as a header, a dotted key or a
// subtable, quoted or not.
const TABLE = /^\s*\[?\s*["']?sandbox_workspace_write["']?\s*[\].=]/;

interface Config {
  readonly path: string;
  readonly text: string;
  readonly before: readonly string[];
  readonly marked: readonly string[] | undefined;
  readonly after: readonly string[];
}

// The folders of the machine store that yapus's commands write from a
// sandboxed shell: the decision record and the project records. The project
// records also hold the receipts of finished slices and the state of an afk
// run beside the handoff's work records, which a project id unknown at
// install keeps from being granted alone. The runtime stays out, since it
// holds what the hooks and checks read as proof beside what a command
// writes, and so do the settings under user-data/state, the rules under
// user-data/rules, the marketplaces, ordo and every parent of them.
export function storeRoots(env: NodeJS.ProcessEnv): string[] {
  const home = env.HOME ?? '';

  return [decisionsDirectory(home), join(userData(home), 'projects')]
    .map((path) => existsSync(path) ? realpathSync(path) : path);
}

// Refuses before any change when the config cannot take the grant.
export function checkGrant(env: NodeJS.ProcessEnv): void {
  refuseTable(readConfig(env), storeRoots(env));
}

// Creates the store roots and writes them between the markers of the Codex
// config, after a copy of the config beside it; a grant already in place
// changes nothing.
export function grantRoots(env: NodeJS.ProcessEnv, now = new Date()): string {
  const config = readConfig(env);

  refuseTable(config, storeRoots(env));

  for (const path of storeRoots(env)) {
    mkdirSync(path, { recursive: true, mode: 0o700 });
  }

  const roots = storeRoots(env);
  const next = withGrant(config, roots);

  if (next === config.text) {
    return `Store roots already granted in ${ config.path }.`;
  }

  const backup = writeConfig(config, next, now);
  const kept = backup === undefined ? '' : ` Previous config kept at ${ backup }.`;
  const done = config.marked === undefined ? 'granted'
    : 'rewritten, replacing the earlier yapus lines,';

  return `Store roots ${ done } in ${ config.path }: ${ roots.join(', ') }.${ kept } `
    + 'New Codex sessions may write there from the sandbox.';
}

// What doctor says of the grant when the flag is not given.
export function describeRoots(env: NodeJS.ProcessEnv): string {
  try {
    const config = readConfig(env);
    const roots = storeRoots(env);
    const block = (config.marked ?? []).join('\n');

    if (block === grantLines(roots).join('\n')) {
      return `Store roots granted in ${ config.path }.`;
    }

    if (config.marked !== undefined) {
      return `Store roots in ${ config.path } differ from ${ roots.join(', ') }. `
        + `Run install or doctor with ${ FLAG } to rewrite them.`;
    }

    const own = [...config.before, ...config.after].some((line) => TABLE.test(line))
      ? ' Its own [sandbox_workspace_write] stays yours to edit: add them to its writable_roots.'
      : ` Run install or doctor with ${ FLAG } to grant them.`;

    return `Store roots not granted in ${ config.path }: ${ roots.join(', ') }.${ own }`;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function readConfig(env: NodeJS.ProcessEnv): Config {
  const path = join(harnessHomes(env).codex, 'config.toml');
  const text = existsSync(path) ? readFileSync(path, 'utf8') : '';
  const lines = text.split('\n');
  const begins = lines.flatMap((line, index) => line.trim() === BEGIN ? [index] : []);
  const ends = lines.flatMap((line, index) => line.trim() === END ? [index] : []);
  const [begin] = begins;
  const [end] = ends;

  if (begin === undefined && end === undefined) {
    return { path, text, before: lines, marked: undefined, after: [] };
  }

  if (begins.length !== 1 || ends.length !== 1 || begin === undefined || end === undefined
    || end < begin) {
    throw new Error(`Codex config ${ path } holds the yapus store roots markers out of order. `
      + `Delete the lines from "${ BEGIN }" to "${ END }" by hand, then run again`);
  }

  return {
    path, text, before: lines.slice(0, begin), marked: lines.slice(begin, end + 1),
    after: lines.slice(end + 1),
  };
}

function refuseTable(config: Config, roots: readonly string[]): void {
  if ([...config.before, ...config.after].some((line) => TABLE.test(line))) {
    throw new Error(`Codex config ${ config.path } holds [sandbox_workspace_write] outside the `
      + 'yapus store roots lines, so nothing was written. Add these to its writable_roots '
      + `by hand: ${ roots.map((path) => JSON.stringify(path)).join(', ') }`);
  }
}

function grantLines(roots: readonly string[]): string[] {
  return [
    BEGIN,
    '[sandbox_workspace_write]',
    `writable_roots = [${ roots.map((path) => JSON.stringify(path)).join(', ') }]`,
    END,
  ];
}

function withGrant(config: Config, roots: readonly string[]): string {
  const block = grantLines(roots);

  if (config.marked !== undefined) {
    return [...config.before, ...block, ...config.after].join('\n');
  }

  const start = config.text === '' || config.text.endsWith('\n') ? config.text
    : `${ config.text }\n`;

  return `${ start }${ block.join('\n') }\n`;
}

// Writes the config through a link to its real file, after a copy named by
// the time; returns the copy, none when there was no config.
function writeConfig(config: Config, next: string, now: Date): string | undefined {
  const isPresent = existsSync(config.path);
  const target = isPresent ? realpathSync(config.path) : config.path;
  const stamp = now.toISOString().replace(/\.\d+Z$/, 'Z').replaceAll(':', '-');
  const backup = isPresent ? join(dirname(config.path), `config_${ stamp }.toml`) : undefined;
  const temp = `${ target }.${ randomUUID() }`;

  if (backup !== undefined) {
    copyFileSync(target, backup, constants.COPYFILE_EXCL);
  }

  mkdirSync(dirname(target), { recursive: true, mode: 0o700 });

  try {
    const mode = isPresent ? statSync(target).mode & 0o777 : 0o600;

    writeFileSync(temp, next, { mode, flag: 'wx' });
    renameSync(temp, target);
  } finally {
    rmSync(temp, { force: true });
  }

  return backup;
}
