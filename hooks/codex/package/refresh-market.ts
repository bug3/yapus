import { randomUUID } from 'node:crypto';
import { existsSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { readRecord } from '../../shared/files/read-record.ts';
import { buildMarket, SEAL } from './build-market.ts';
import { getDigest } from './get-digest.ts';

export function refreshMarket(target: string): string | undefined {
  const receipt = join(target, SEAL);

  if (!existsSync(receipt)) {
    throw new Error('Unrecognized marketplace. Build into a clean directory first');
  }

  const before = readRecord(receipt);

  if (before.format !== 1 || before.digest !== getDigest(target, SEAL)) {
    throw new Error('The marketplace was modified. Keep local changes and use a fresh build');
  }

  const next = `${ target }.next-${ randomUUID() }`;
  const previous = `${ target }.previous-${ randomUUID() }`;

  buildMarket(next);

  if (getDigest(next, SEAL) === before.digest) {
    rmSync(next, { recursive: true });

    return undefined;
  }

  renameSync(target, previous);

  try {
    renameSync(next, target);
  } catch (error) {
    renameSync(previous, target);

    throw error;
  }

  return previous;
}
