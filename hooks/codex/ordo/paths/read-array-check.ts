import { lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { getExclusion } from '../../../shared/exclusion/get-exclusion.ts';
import { hashText } from '../../../shared/files/hash-text.ts';
import { runGit } from '../../../shared/git/run-git.ts';
import { patchFiles } from '../../session/patch-files.ts';
import type { Hook } from '../../session/read-hook.ts';
import { validPath } from '../../session/valid-path.ts';
import { selectRules } from '../select-rules.ts';

// Look for one array parameter and a direct return expression. A callback
// might still mutate its input, so this is a prompt to check, never a veto.
const DIRECT = /^(?:export\s+)?function\s+([\w$]+)\s*\(\s*([\w$]+)\s*:\s*(?:[\w$.]+\[\]|Array<[\w$.]+>)\s*\)\s*(?::[^;{}\n]{1,160})?\s*\{\s*return\s+\2\.(?:map|filter|find|some|every|slice|join|includes|flatMap|reduce|at|toSorted|toReversed)\s*\([^;{}]{0,1024}\)\s*;?\s*\}/gm;
const MAX_BYTES = 256 * 1024;

// A directory where Git did not finish, with what the runner threw.
export interface Silence {
  readonly directory: string;
  readonly error: unknown;
}

// The reminder of TS-3 for the written declarations, undefined when none is
// due, and the first directory of a written file where Git did not finish.
export interface ArrayCheck {
  readonly note: string | undefined;
  readonly silence: Silence | undefined;
}

interface Written {
  readonly project: string;
  readonly full: string;
  readonly silence?: Silence;
}

export function readArrayCheck(hook: Hook, command: string, directory: string): ArrayCheck {
  const { input } = hook;
  const response = input.tool_response;

  if (typeof response !== 'string' || !response.startsWith('Exit code: 0\n')
    || input.error !== undefined || typeof input.cwd !== 'string') {
    return { note: undefined, silence: undefined };
  }

  const { cwd } = input;
  const root = runGit(['rev-parse', '--show-toplevel'], hook.initial, hook.env);
  const project = root.status === 0 ? root.stdout.trimEnd() : hook.initial;
  const written = new Set(response.split('\n').filter((line) => /^[AM] /.test(line))
    .map((line) => resolve(cwd, line.slice(2))));
  const targets = patchFiles(command).flatMap(({ after, added, isDeleted }) => {
    const file = resolve(cwd, after);
    const stat = lstatSync(file, { throwIfNoEntry: false });

    if (isDeleted || !written.has(file) || stat?.isFile() !== true || stat.size > MAX_BYTES) {
      return [];
    }

    const target = locate(hook, project, file);

    return target === undefined ? [] : [{ ...target, added }];
  });
  const silence = targets.find((target) => target.silence !== undefined)?.silence;

  return { note: reminder(hook, directory, targets), silence };
}

function reminder(
  hook: Hook,
  directory: string,
  targets: readonly (Written & { readonly added: readonly string[] })[],
): string | undefined {
  const { input } = hook;
  const checks = targets.flatMap((target) => {
    const { added } = target;
    const path = relative(target.project, target.full);

    if (!path.endsWith('.ts') || !validPath(path)) {
      return [];
    }

    const { full } = target;

    const changes = new Set(added.filter((line) => /\w/.test(line)));
    const text = readFileSync(full, 'utf8').replaceAll('\r\n', '\n');
    const offsets = new Map<string, number>();

    // A repeated line does not identify which declaration the patch touched.
    for (const line of text.matchAll(/^.+$/gm)) {
      if (changes.has(line[0])) {
        offsets.set(line[0], offsets.has(line[0]) ? -1 : line.index);
      }
    }

    const unique = [...offsets.values()].filter((offset) => offset >= 0);
    const seen = new Map<string, number>();

    return Array.from(text.matchAll(DIRECT)).flatMap((match) => {
      const declaration = match[1] ?? '';
      const at = seen.get(declaration) ?? 0;

      seen.set(declaration, at + 1);

      return unique.some((pos) => pos >= match.index && pos < match.index + match[0].length)
        ? [{ project: target.project, path, declaration, at, name: match[2] }] : [];
    });
  });

  if (checks.length === 0) {
    return undefined;
  }

  const groups = [...Map.groupBy(checks, (check) => check.project)];
  const standard = groups.flatMap(([repository, group]) =>
    selectRules(hook.root, repository, [...new Set(group.map(({ path }) => path))].sort()))
    .find((rule) => rule.id === 'TYPESCRIPT');
  const rule = standard?.body.split('\n').find((line) => line.startsWith('## TS-3.'));

  if (rule === undefined || standard === undefined) {
    return undefined;
  }

  let remaining = 8;
  const fresh = checks.filter(({ project: repository, path, declaration, at }) => {
    if (remaining === 0) {
      return false;
    }

    const key = hashText(JSON.stringify(
      [input.turn_id, standard.version, repository, path, declaration, at],
    ));

    try {
      writeFileSync(join(directory, `${ key }.check`), '', { flag: 'wx', mode: 0o600 });
      remaining--;

      return true;
    } catch {
      return false;
    }
  });

  if (fresh.length === 0) {
    return undefined;
  }

  return [rule, 'Review the declaration even if the patch changed only its body. '
    + 'If this array is only read, add readonly to its parameter before finishing. '
    + 'Keep intentional mutations. Check only the edited functions. File and parameter data:',
  JSON.stringify(fresh.map(({ path, declaration, at, name }) =>
    ({ path, declaration, at, name })))].join('\n');
}

// The repository that holds a written file and the file's path under the real
// path of its directory, so a sibling worktree or a symlinked cwd is read as its
// own repository; a file outside every repository stays with project, and one in
// an excluded repository gives undefined. Where Git does not finish, as when it
// passes the runner's time limit, for the exclusion list's lookup or for the
// repository's, the file stands alone in its directory, so only the rules its
// name selects apply, and silence holds the failure.
function locate(hook: Hook, project: string, file: string): Written | undefined {
  const directory = realpathSync(dirname(file));
  const full = join(directory, basename(file));

  try {
    if (getExclusion(directory, hook.home, hook.env).kind === 'excluded') {
      return undefined;
    }

    const top = runGit(['rev-parse', '--show-toplevel'], directory, hook.env);

    return { project: top.status === 0 ? top.stdout.trimEnd() : project, full };
  } catch (error) {
    return { project: directory, full, silence: { directory, error } };
  }
}
