import { createHash, randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { readRecord } from '../../../shared/files/read-record.ts';
import { writeRecord } from '../../../shared/files/write-record.ts';
import { parseLines } from '../../../shared/handoff/session-log.ts';
import { getMemoryDirectory } from '../../../shared/memory/get-memory-directory.ts';
import { prepareMemoryDirectory } from '../../../shared/memory/prepare-memory-directory.ts';
import { findSessionFile } from '../../../shared/sessions/find-session-file.ts';
import { getHarnessDirectory } from '../../../shared/sessions/get-session-path.ts';
import { getDigest } from '../../package/get-digest.ts';
import { witnessed } from '../../session/prompt-proof.ts';
import type { Source } from '../record-choice.ts';

const MOVES: readonly string[] = ['Create missing work, rules and reference directories'];

export function prepareLayout(owner: Source, project: string, accepted?: string): string {
  const memory = getMemoryDirectory(project);

  if (existsSync(memory) && realpathSync(memory) !== memory) {
    throw new Error('Refusing a linked memory directory');
  }

  const hash = existsSync(memory) ? getDigest(memory) : undefined;
  const digest = createHash('sha256').update(JSON.stringify([project, MOVES, hash]))
    .digest('hex').slice(0, 16);
  const preview = join(owner.runtime, 'memento/layout.json');

  if (accepted === undefined) {
    writeRecord(preview, { digest, time: Date.now() });

    return JSON.stringify({
      moves: MOVES, digest, confirmation: `Confirm in chat with "approve ${ digest }"`,
    });
  }

  const saved = readRecord(preview);
  const log = findSessionFile(getHarnessDirectory(project, 'codex'), owner.session);
  const expected = `approve ${ digest }`;

  if (saved.digest !== digest || accepted !== digest || log.kind !== 'file'
    || !parseLines(readFileSync(log.path, 'utf8')).some((line) =>
      line.prompt === expected && Date.parse(line.time) > Number(saved.time)
      && witnessed(owner.runtime, line.time, expected))) {
    throw new Error('Missing explicit approval or changed preview. Preview again');
  }

  const backup = join(owner.home, '.yapus/backups', randomUUID());

  mkdirSync(backup, { recursive: true, mode: 0o700 });

  if (hash !== undefined) {
    const copy = join(backup, 'memory');

    cpSync(memory, copy, { recursive: true, errorOnExist: true, force: false });

    if (getDigest(copy) !== hash) {
      throw new Error('Backup differs from source. Preview again');
    }
  }

  const applied = prepareMemoryDirectory(project);

  if (applied.kind === 'failure') {
    throw new Error(`${ applied.detail }. Backup ${ backup }`);
  }

  return JSON.stringify({ status: applied.kind, backup });
}
