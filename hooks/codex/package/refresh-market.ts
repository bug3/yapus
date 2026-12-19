import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readRecord } from '../../shared/files/read-record.ts';
import { isRecord } from '../../shared/is-record.ts';
import { buildMarket, currentMarket, SEAL } from './build-market.ts';
import { getDigest } from './get-digest.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type Move = (from: string, to: string) => void;

// Rebuilds the current market of a market directory from this checkout. The
// registered current/ stands at every instant: the new market is built into
// next/<uuid>/, then each of its folders replaces the one in current/, whose
// earlier folder goes to previous/<uuid>/, and the seal comes last. A rerun
// after a death first finishes the swap it finds. Returns the previous
// market's path, or undefined when the rebuild equals the current market.
export function refreshMarket(given: string, move: Move = renameSync): string | undefined {
  const directory = resolve(given);
  const current = currentMarket(directory);
  const resumed = findInterrupted(directory);

  if (resumed !== undefined) {
    swap(directory, resumed, move);
  }

  const receipt = join(current, SEAL);

  if (!existsSync(receipt)) {
    throw new Error('Unrecognized marketplace. Build into a clean directory first');
  }

  const before = readRecord(receipt);

  if (before.format !== 1 || before.digest !== getDigest(current, SEAL)) {
    throw new Error('The marketplace was modified. Keep local changes and use a fresh build');
  }

  const id = randomUUID();
  const next = join(directory, 'next', id);

  mkdirSync(join(directory, 'next'), { recursive: true });
  buildMarket(next);

  const built = readRecord(join(next, SEAL));

  if (built.format !== 1 || built.digest !== getDigest(next, SEAL)) {
    rmSync(next, { recursive: true, force: true });

    throw new Error('The rebuilt marketplace does not match its seal. Run upgrade again');
  }

  if (built.digest === before.digest) {
    rmSync(next, { recursive: true });

    return resumed === undefined ? undefined : join(directory, 'previous', resumed);
  }

  swap(directory, id, move);

  return join(directory, 'previous', id);
}

// The id of a next/<uuid>/ that still holds its seal: a swap a death stopped.
// One without its seal is what a death left after the swap's last rename.
function findInterrupted(directory: string): string | undefined {
  const folder = join(directory, 'next');
  const ids = existsSync(folder) ? readdirSync(folder).filter((name) => UUID.test(name)) : [];

  ids.filter((id) => !existsSync(join(folder, id, SEAL))).forEach((id) => {
    rmSync(join(folder, id), { recursive: true, force: true });
  });

  return ids.find((id) => existsSync(join(folder, id, SEAL)));
}

// Moves each entry of next/<id>/ into current/ and the one it replaces into
// previous/<id>/, then each plugin folder the new manifest no longer names,
// then the seal. Each step is one rename, skipped when done, so a rerun
// finishes.
function swap(directory: string, id: string, move: Move): void {
  const current = currentMarket(directory);
  const next = join(directory, 'next', id);
  const previous = join(directory, 'previous', id);
  const units = [
    ...readdirSync(next).filter((name) => name !== 'plugins' && name !== SEAL),
    ...existsSync(join(next, 'plugins'))
      ? readdirSync(join(next, 'plugins')).map((name) => join('plugins', name)) : [],
  ];

  mkdirSync(join(previous, 'plugins'), { recursive: true });

  for (const unit of units) {
    if (existsSync(join(current, unit))) {
      move(join(current, unit), join(previous, unit));
    }

    move(join(next, unit), join(current, unit));
  }

  for (const unit of dropped(current)) {
    move(join(current, unit), join(previous, unit));
  }

  if (existsSync(join(current, SEAL))) {
    move(join(current, SEAL), join(previous, SEAL));
  }

  move(join(next, SEAL), join(current, SEAL));
  rmSync(next, { recursive: true, force: true });
}

// The plugin folders of a market its manifest does not name.
function dropped(market: string): string[] {
  const { plugins } = readRecord(join(market, '.agents/plugins/marketplace.json'));
  const named = new Set(Array.isArray(plugins)
    ? plugins.map((entry: unknown) => isRecord(entry) ? entry.name : undefined) : []);

  return readdirSync(join(market, 'plugins')).filter((name) => !named.has(name))
    .map((name) => join('plugins', name));
}
