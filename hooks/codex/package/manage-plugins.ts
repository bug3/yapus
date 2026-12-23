import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { getFirstLine } from '../../shared/get-first-line.ts';
import { isRecord } from '../../shared/is-record.ts';
import { type Fields, readRecord } from '../../shared/files/read-record.ts';
import { harnessHomes } from '../../shared/store/layout/harness-homes.ts';
import { codexRuntime } from '../../shared/store/layout/machine-store.ts';
import { buildMarket, currentMarket } from './build-market.ts';
import { getDigest } from './get-digest.ts';
import { refreshMarket } from './refresh-market.ts';
import { manageNativeAgents } from './agents/native-agent.ts';
import { plugin, resolvePlugins, SOURCE } from './resolve-plugins.ts';
import { checkGrant, describeRoots, grantRoots } from './store-roots.ts';

interface Client {
  readonly cli: string;
  readonly env: NodeJS.ProcessEnv;
}

export interface Selection {
  readonly action: string;
  readonly name: string;
  readonly directory: string;
  readonly writableRoots?: boolean;
}

// What applyAction needs of managePlugins: the client, the selection and the
// marketplace as Codex lists it.
interface Work {
  readonly client: Client;
  readonly action: string;
  readonly root: string;
  readonly names: readonly string[];
  readonly installed: readonly Fields[];
  readonly invoke: (args: readonly string[]) => string;
}

const TIMEOUT = 20000;

export function managePlugins(client: Client, selection: Selection): string[] {
  const { action, name, directory } = selection;
  const names = resolvePlugins(name);

  if (!['install', 'doctor', 'remove', 'upgrade'].includes(action)) {
    throw new Error('Expected install, upgrade, doctor or remove');
  }

  const isGrant = selection.writableRoots === true;

  // A config that cannot take the store roots is refused before any change.
  if (isGrant) {
    checkGrant(client.env);
  }

  const invoke = (args: readonly string[]) => execFileSync(client.cli, args, {
    env: client.env, encoding: 'utf8', timeout: TIMEOUT, stdio: ['ignore', 'pipe', 'pipe'],
  });

  // Codex cannot list a marketplace whose folder is gone; a build at the same path restores it.
  if ((action === 'remove' || action === 'doctor') && !existsSync(currentMarket(directory))) {
    throw new Error(`Local yapus marketplace missing at ${ resolve(directory) }. `
      + 'Run build at that path to bring back remove and doctor');
  }

  const root = realpathSync(currentMarket(directory));
  const listing = invoke(['plugin', 'marketplace', 'list', '--json']);
  const marketplaces = records(listing, 'marketplaces');
  const current = marketplaces.find((source) => source.name === 'yapus');

  if (current !== undefined && current.root !== root) {
    throw new Error('Different yapus source. Check codex plugin marketplace list');
  }

  if (action === 'install') {
    verifyMarket(root);

    if (current === undefined) {
      invoke(['plugin', 'marketplace', 'add', root]);
    }
  } else if (current === undefined) {
    throw new Error('Missing local yapus marketplace. Install it first');
  }

  const installed = records(invoke(['plugin', 'list', '-m', 'yapus', '--json']), 'installed');

  if (action === 'remove') {
    const removed = (name === 'yapus' ? names.reverse() : [name])
      .filter((key) => installed.some((pkg) => pkg.name === key))
      .map((key) => {
        invoke(['plugin', 'remove', `${ key }@yapus`]);

        return `${ key } removed. Yapus history retained.`;
      });

    return name === 'yapus' || name === 'orchestra'
      ? [...removed, ...manageNativeAgents(harnessHomes(client.env).codex, SOURCE, 'remove')]
      : removed;
  }

  if (action === 'upgrade') {
    process.stderr.write(`Yapus packages. ${ upgradeList(names, installed) }\n`);
  }

  const previous = action === 'upgrade' ? refreshMarket(directory) : undefined;

  try {
    return [...applyAction({ client, action, root, names, installed, invoke }, previous),
      ...action !== 'doctor' && names.includes('orchestra')
        ? manageNativeAgents(harnessHomes(client.env).codex, SOURCE, 'install') : [],
      ...storeRootsLines(client.env, action, isGrant)];
  } catch (error) {
    throw kept(error, previous);
  }
}

// The store roots: written on the flag, named by doctor without it.
function storeRootsLines(env: NodeJS.ProcessEnv, action: string, isGrant: boolean): string[] {
  if (isGrant) {
    return [grantRoots(env)];
  }

  return action === 'doctor' ? [describeRoots(env)] : [];
}

// The install, upgrade or doctor of each selected plugin; an upgrade's result
// names the marketplace it kept.
function applyAction(work: Work, previous: string | undefined): string[] {
  const { client, action, root, names, installed, invoke } = work;
  const changes = names.map((key) => {
    const found = installed.find((pkg) => pkg.name === key);
    const { version: expected } = plugin(key);

    const profile = harnessHomes(client.env).codex;
    const cache = join(profile, 'plugins/cache/yapus', key, expected);
    const matches = () => existsSync(cache)
      && getDigest(cache) === getDigest(join(root, 'plugins', key));

    if (action === 'doctor') {
      if (found?.version === expected && !matches()) {
        return `${ key } cache differs from its local marketplace. Verify before running hooks.`;
      }

      return diagnose(client.env, key, found);
    }

    if (found?.enabled === true && found.version === expected && matches()) {
      return `${ key } ${ expected } already installed`;
    }

    invoke(['plugin', 'add', `${ key }@yapus`]);

    if (!matches()) {
      throw new Error(`${ key } files differ from the verified package. Check the cache`);
    }

    return `${ key } ${ expected } installed. Review the hooks and restart the session.`;
  });

  return previous === undefined ? changes : [`Previous marketplace kept at ${ previous }`,
    ...changes];
}

// An upgrade keeps its selection, missing plugins among it, and names them before any change.
function upgradeList(names: readonly string[], installed: readonly Fields[]): string {
  const missing = names.filter((key) => !installed.some((pkg) => pkg.name === key));
  const disabled = names.filter((key) =>
    installed.some((pkg) => pkg.name === key && pkg.enabled !== true));

  return [
    `Upgrade selects ${ names.join(', ') }.`,
    ...missing.length > 0
      ? [`Not installed, added with their hooks: ${ missing.join(', ') }.`] : [],
    ...disabled.length > 0 ? [`Disabled, added again: ${ disabled.join(', ') }.`] : [],
  ].join(' ');
}

// After the swap the message is the one record of the saved marketplace.
function kept(error: unknown, previous: string | undefined): Error {
  const failure = error instanceof Error ? error : new Error(String(error));

  return previous === undefined ? failure : new Error(
    `${ getFirstLine(failure) }. Previous marketplace kept at ${ previous }`, { cause: failure });
}

function records(text: string, key: string): Fields[] {
  const response: unknown = JSON.parse(text);

  if (!isRecord(response) || !Array.isArray(response[key]) || !response[key].every(isRecord)) {
    throw new Error('Unexpected Codex plugin listing');
  }

  return response[key];
}

function verifyMarket(directory: string): void {
  const temp = mkdtempSync(join(tmpdir(), 'yapus-market-'));

  try {
    const expected = join(temp, 'market');

    buildMarket(expected);

    if (getDigest(expected) !== getDigest(directory)) {
      throw new Error('Local marketplace differs from this checkout. Rebuild before installing');
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function diagnose(env: NodeJS.ProcessEnv, key: string, installed?: Fields): string {
  const { version } = plugin(key);

  if (installed?.enabled !== true || installed.version !== version) {
    return `${ key } missing, disabled or outdated. Install ${ key } ${ version }.`;
  }

  const id = env.CODEX_THREAD_ID;

  // A hook leaves its mark under the session's id, which Codex gives only to
  // the commands of that session.
  if (id === undefined) {
    return `${ key } ${ version } installed. Run doctor from a Codex session to check that its `
      + 'hooks run.';
  }

  const stamp = join(codexRuntime(env, id), key, 'active.json');

  if (existsSync(stamp)) {
    const active = readRecord(stamp);

    if (active.format === 1 && active.version === version && typeof active.turn === 'string') {
      return `${ key } ${ version } hook ran for this thread`;
    }
  }

  return `${ key } ${ version } installed. Hook unverified. Review /hooks or Hook settings.`;
}
