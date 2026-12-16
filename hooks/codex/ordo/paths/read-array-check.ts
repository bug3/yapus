import { lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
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

export function readArrayCheck(
  hook: Hook,
  command: string,
  directory: string,
): string | undefined {
  const { input } = hook;
  const response = input.tool_response;

  if (typeof response !== 'string' || !response.startsWith('Exit code: 0\n')
    || input.error !== undefined || typeof input.cwd !== 'string') {
    return undefined;
  }

  const { cwd } = input;
  const root = runGit(['rev-parse', '--show-toplevel'], hook.initial, hook.env);
  const project = root.status === 0 ? root.stdout.trimEnd() : hook.initial;
  const written = new Set(response.split('\n').filter((line) => /^[AM] /.test(line))
    .map((line) => resolve(cwd, line.slice(2))));
  const checks = patchFiles(command).flatMap(({ after, added, isDeleted }) => {
    const full = resolve(cwd, after);
    const path = relative(project, full);

    if (isDeleted || !written.has(full) || !path.endsWith('.ts') || !validPath(path)) {
      return [];
    }

    const stat = lstatSync(full, { throwIfNoEntry: false });

    if (stat?.isFile() !== true || stat.size > MAX_BYTES || realpathSync(full) !== full) {
      return [];
    }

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
        ? [{ path, declaration, at, name: match[2] }] : [];
    });
  });

  if (checks.length === 0) {
    return undefined;
  }

  const paths = [...new Set(checks.map((check) => check.path))].sort();
  const standard = selectRules(hook.root, project, paths).find((rule) => rule.id === 'TYPESCRIPT');
  const rule = standard?.body.split('\n').find((line) => line.startsWith('## TS-3.'));

  if (rule === undefined || standard === undefined) {
    return undefined;
  }

  let remaining = 8;
  const fresh = checks.filter(({ path, declaration, at }) => {
    if (remaining === 0) {
      return false;
    }

    const key = hashText(JSON.stringify([input.turn_id, standard.version, path, declaration, at]));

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
  JSON.stringify(fresh)].join('\n');
}
