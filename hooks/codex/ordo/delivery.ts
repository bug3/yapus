import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Hook } from '../session/read-hook.ts';
import { field, readRecord } from '../../shared/files/read-record.ts';
import { writeRecord } from '../../shared/files/write-record.ts';
import type { Rule } from './select-rules.ts';

const CONTEXT_BYTES = 20000;
// A tool denial takes a shorter path through the client than additionalContext.
const REASON_BYTES = 7200;

function digest(parts: unknown): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

export function delivery(hook: Hook): string {
  const agent = digest([hook.session, hook.input.agent_id]);
  const dir = join(hook.runtime, 'ordo', agent);
  const active = join(dir, 'context.json');

  if (['SessionStart', 'SubagentStart', 'PostCompact'].includes(hook.event)
    || !existsSync(active)) {
    writeRecord(active, { epoch: randomUUID() });
  }

  const epoch = field(readRecord(active), 'epoch');
  const directory = join(dir, digest([epoch, hook.version]));

  mkdirSync(directory, { recursive: true, mode: 0o700 });

  return directory;
}

// Parallel calls within a single response cannot have seen each other's feedback.
export function advance(directory: string): void {
  for (const name of readdirSync(directory).filter((file) => file.endsWith('.pending'))) {
    const path = join(directory, name);

    try {
      renameSync(path, path.replace(/\.pending$/, '.sent'));
    } catch (error) {
      if (existsSync(path)) {
        throw error;
      }
    }
  }
}

export function supply(
  directory: string,
  rules: readonly Rule[],
  request: { readonly paths: readonly string[]; readonly patch: boolean },
): { text: string; block: boolean } {
  const paths = [...new Set(request.paths)].sort();
  const missing = rules.filter(({ version }) => !existsSync(join(directory, `${ version }.sent`)));

  if (missing.length === 0) {
    return { text: '', block: false };
  }

  const isPatch = request.patch;
  const limit = isPatch ? REASON_BYTES : CONTEXT_BYTES;
  const key = digest([paths, rules.map(({ version }) => version)]);

  if (isPatch && !firstAttempt(join(directory, `${ key }.retry`))) {
    return { text: 'Delivery unconfirmed. Request an independent review.', block: false };
  }

  let remaining = limit;
  const bodies = missing.flatMap(({ id, version, body }) => {
    const bytes = Buffer.byteLength(body) + 2;

    if (bytes > remaining) {
      return [];
    }

    remaining -= bytes;
    writeRecord(join(directory, `${ version }.pending`), { id, version, paths });

    return [body];
  });

  if (bodies.length < missing.length) {
    bodies.push('Some rules did not fit. Request the explicit paths separately before editing.');
  }

  return { text: bodies.join('\n\n'), block: isPatch };
}

function firstAttempt(path: string): boolean {
  try {
    writeFileSync(path, '', { flag: 'wx', mode: 0o600 });

    return true;
  } catch (error) {
    if (!existsSync(path)) {
      throw error;
    }

    return false;
  }
}
