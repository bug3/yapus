import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { buildCurrent } from '../../../hooks/codex/package/build-market.ts';
import { managePlugins } from '../../../hooks/codex/package/manage-plugins.ts';
import type { Lab } from './make-lab.ts';

const MARKET = 'local market';
const CONFIG = 'config.toml';
// Stands for a lab's root in the config of a kept installation.
const LAB = '<lab>';
// The CLI may still be closing its files after it exits.
const REMOVE = { recursive: true, force: true, maxRetries: 5, retryDelay: 80 } as const;

// Installs the plugin, or all for yapus, in the lab as a person does, and returns the market.
// In a live run the client installs each choice once, in the folder YAPUS_INSTALLED names, and
// every lab without a plugin gets a copy, since one installation takes a third of a test.
export function installYapus(lab: Lab, name = 'yapus'): string {
  const store = process.env.YAPUS_INSTALLED;

  if (store === undefined || existsSync(join(lab.codex, 'plugins'))) {
    return install(lab, name);
  }

  const kept = join(store, name);

  if (!existsSync(kept)) {
    keep(lab, name, store);
  }

  return copy(kept, lab);
}

function install(lab: Pick<Lab, 'root' | 'cli' | 'env'>, name: string): string {
  const directory = join(lab.root, MARKET);

  buildCurrent(directory);
  managePlugins(lab, { action: 'install', name, directory });

  return directory;
}

// Installs into an empty lab and moves it to its place in one step, so that a test file that
// runs beside this one finds the whole of it or none.
function keep(lab: Lab, name: string, store: string): void {
  const root = mkdtempSync(join(store, 'new-'));
  const codex = join(root, 'codex');
  const env = { ...lab.env, HOME: join(root, 'home'), CODEX_HOME: codex };

  mkdirSync(env.HOME);
  mkdirSync(codex);
  install({ root, cli: lab.cli, env }, name);
  rmSync(join(codex, 'tmp'), REMOVE);

  const config = join(codex, CONFIG);

  writeFileSync(config, readFileSync(config, 'utf8').replaceAll(root, LAB));

  try {
    renameSync(root, join(store, name));
  } catch (error) {
    // Another file kept it first.
    if (!existsSync(join(store, name))) {
      throw error;
    }

    rmSync(root, REMOVE);
  }
}

// An installation adds its tables at the end of the config, the one file that names the lab.
function copy(kept: string, lab: Lab): string {
  const config = join(lab.codex, CONFIG);
  const before = existsSync(config) ? `${ readFileSync(config, 'utf8').trimEnd() }\n\n` : '';
  const added = readFileSync(join(kept, 'codex', CONFIG), 'utf8').replaceAll(LAB, lab.root);

  cpSync(join(kept, MARKET), join(lab.root, MARKET), { recursive: true });
  cpSync(join(kept, 'codex'), lab.codex, { recursive: true });
  writeFileSync(config, before + added);

  return join(lab.root, MARKET);
}
