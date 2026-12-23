import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isRecord } from '../../../shared/is-record.ts';
import type { Snapshot } from '../roles/sources.ts';

interface Edit {
  readonly path: string;
  readonly text: string;
}

function isEdit(edit: unknown): edit is Edit {
  return isRecord(edit) && typeof edit.path === 'string' && typeof edit.text === 'string'
    && edit.path.trim() === edit.path && !/[\u0085\u2028\u2029]/u.test(edit.path)
    && !edit.text.includes('\0') && !/\r(?!\n)/u.test(edit.text);
}

function lines(text: string, sign: string): string[] {
  return text === '' ? [] : text.replaceAll('\r\n', '\n').replace(/\n$/u, '').split('\n')
    .map((line) => sign + line);
}

// Only the parent constructs patch headers. No path or patch directive from the reply can
// introduce a destination outside the selected files. The directory is fresh for this job.
export function proposal(answer: string, files: Snapshot['files'], folder: string): string {
  let reply: unknown;

  try {
    reply = JSON.parse(answer);
  } catch {
    throw new Error('Expected JSON with the files Claude changed');
  }

  if (!isRecord(reply) || !Array.isArray(reply.files) || !reply.files.every(isEdit)
    || reply.files.length === 0 || new Set(reply.files.map((edit) => edit.path)).size
      !== reply.files.length) {
    throw new Error('Expected one entry per changed file from Claude');
  }

  const edits: readonly Edit[] = reply.files;
  const changes = edits.flatMap(({ path, text }) => {
    const original = files.find((file) => file.path === path);

    if (original === undefined || original.text === text || text === '') {
      throw new Error('Claude must return changed, nonempty files within the given paths');
    }

    const header = original.text === undefined ? [`*** Add File: ${ path }`]
      : [`*** Update File: ${ path }`, '@@', ...lines(original.text, '-')];

    return [...header, ...lines(text, '+')];
  });

  mkdirSync(folder, { mode: 0o700 });

  for (const { path, text } of edits) {
    const output = join(folder, path);

    mkdirSync(dirname(output), { recursive: true, mode: 0o700 });
    writeFileSync(output, text, { flag: 'wx', mode: 0o600 });
  }

  return ['*** Begin Patch', ...changes, '*** End Patch'].join('\n');
}
