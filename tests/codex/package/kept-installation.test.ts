import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { getDigest } from '../../../hooks/codex/package/get-digest.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { type Lab, live, makeLab } from '../fixtures/make-lab.ts';
import { startProvider } from '../fixtures/start-provider.ts';

test('a copy of a kept installation is what the client installs', live, async (t) => {
  const real = await installed(t, undefined);
  const store = join(real.root, 'store');

  mkdirSync(store);
  const first = await installed(t, store);
  const second = await installed(t, store);

  assert.deepEqual(factsOf(first), factsOf(real));
  assert.deepEqual(factsOf(second), factsOf(real));
});

// A lab whose client has a provider and yapus, installed by the client itself with no store.
async function installed(t: TestContext, store: string | undefined): Promise<Lab> {
  const lab = makeLab(t);
  const saved = process.env.YAPUS_INSTALLED;
  const provider = await startProvider(lab, ['finish'], {});

  provider.close();

  if (store === undefined) {
    delete process.env.YAPUS_INSTALLED;
  } else {
    process.env.YAPUS_INSTALLED = store;
  }

  try {
    installYapus(lab);
  } finally {
    if (saved === undefined) {
      delete process.env.YAPUS_INSTALLED;
    } else {
      process.env.YAPUS_INSTALLED = saved;
    }
  }

  return lab;
}

// The config with the lab's root and its provider's port left out, and what stands beside it.
function factsOf(lab: Lab) {
  const config = readFileSync(join(lab.codex, 'config.toml'), 'utf8')
    .replaceAll(lab.root, '<lab>').replace(/127\.0\.0\.1:\d+/, '<port>');

  return {
    config: config.split('\n').filter((line) => line !== ''),
    plugins: getDigest(join(lab.codex, 'plugins')),
    agents: getDigest(join(lab.codex, 'agents')),
    market: getDigest(join(lab.root, 'local market')),
  };
}
