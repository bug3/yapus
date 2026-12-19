import { createHash, randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { readRecord } from '../../../shared/files/read-record.ts';
import { writeRecord } from '../../../shared/files/write-record.ts';
import { parseLines } from '../../../shared/handoff/session-log.ts';
import { prepareMemoryDirectory } from '../../../shared/memory/prepare-memory-directory.ts';
import { findSessionFile } from '../../../shared/sessions/find-session-file.ts';
import { getHarnessDirectory } from '../../../shared/sessions/get-session-path.ts';
import { applyMoves } from '../../../shared/upgrade/apply-moves.ts';
import { findMoves } from '../../../shared/upgrade/find-moves.ts';
import { getDigest } from '../../package/get-digest.ts';
import { witnessed } from '../../session/prompt-proof.ts';
import type { Source } from '../record-choice.ts';

export function prepareLayout(
  owner: Source,
  project: string,
  request: { action: string; accepted?: string },
): string {
  const { action, accepted } = request;
  const root = join(project, '.yapus');
  const folders = action === 'upgrade' ? ['prompts', 'plans', 'sessions'] : ['memory'];
  const found = action === 'upgrade' ? findMoves(project) : undefined;
  const proposal = found ?? {
    moves: ['Create missing work, rules and reference directories'], left: [],
  };
  const before = folders.filter((name) => existsSync(join(root, name))).map((name) => {
    const directory = join(root, name);

    if (realpathSync(directory) !== directory) {
      throw new Error('Refusing a linked memory or project history directory');
    }

    return { name, hash: getDigest(directory) };
  });
  // Consent itself appends a prompt, so only its source log changes between
  // preview and apply. Upgrade never overwrites a session file.
  const affected = before.filter(({ name }) => name !== 'sessions');
  const digest = createHash('sha256').update(JSON.stringify([project, action, proposal, affected]))
    .digest('hex').slice(0, 16);
  const preview = join(owner.runtime, 'memento/layout.json');

  if (accepted === undefined) {
    writeRecord(preview, { digest, time: Date.now() });

    return JSON.stringify({
      ...proposal, digest, confirmation: `Confirm in chat with "approve ${ digest }"`,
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

  for (const { name, hash } of before) {
    const copy = join(backup, name);

    cpSync(join(root, name), copy, { recursive: true, errorOnExist: true, force: false });

    if (getDigest(copy) !== hash) {
      throw new Error('Backup differs from source. Preview again');
    }
  }

  // A log or plan that arrived after its folder was backed up has no
  // approval and no backup, so only the approved moves run.
  if (found !== undefined && JSON.stringify(findMoves(project)) !== JSON.stringify(found)) {
    throw new Error(`Moves differ from the approved preview. Backup ${ backup }. Preview again`);
  }

  const applied = found === undefined ? prepareMemoryDirectory(project)
    : applyMoves(project, found.moves);

  if (applied.kind === 'failure') {
    throw new Error(`${ applied.detail }. Backup ${ backup }`);
  }

  return JSON.stringify({ status: applied.kind, backup, left: proposal.left });
}
