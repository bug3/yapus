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
const LEFT_NEXT = {
  denial: 'The retry adds what fits as context.',
  context: 'Request the explicit paths separately before editing.',
} as const;
const RETRY_NOTE = 'Delivery unconfirmed: this patch was written before these rules. '
  + 'Request an independent review.';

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

  const key = digest([paths, rules.map(({ version }) => version)]);
  // One denial per patch and rule set; its retry gets the rules left out as context.
  const isDenial = request.patch && firstAttempt(join(directory, `${ key }.retry`));
  let remaining = isDenial ? REASON_BYTES : CONTEXT_BYTES;
  const sent = missing.filter(({ body }) => {
    const bytes = Buffer.byteLength(body) + 2;

    if (bytes > remaining) {
      return false;
    }

    remaining -= bytes;

    return true;
  });
  const left = missing.filter((rule) => !sent.includes(rule)).map(({ id }) => id);

  for (const { id, version } of sent) {
    writeRecord(join(directory, `${ version }.pending`), { id, version, paths });
  }

  const bodies = sent.map(({ body }) => body);
  const leftOut = left.length > 0 ? `Rules that did not fit: ${ left.join(', ') }. ` : '';

  // A retry passes, so it asks for a review even when every rule fits.
  if (request.patch && !isDenial) {
    bodies.push(`${ leftOut }${ RETRY_NOTE }`);
  } else if (leftOut !== '') {
    bodies.push(`${ leftOut }${ isDenial ? LEFT_NEXT.denial : LEFT_NEXT.context }`);
  }

  return { text: bodies.join('\n\n'), block: isDenial };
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
