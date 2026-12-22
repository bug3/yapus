import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readCodex } from '../../../../../../hooks/claude/orchestra/codex/account/read-codex.ts';
import { makeCodex } from '../../../../../helpers/codex/make-codex.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

test('reports the weekly use and UTC reset when the weekly window is secondary', async (t) => {
  const { bin } = makeCodex(t, {
    limits: {
      ordinaryUsageAllowed: true,
      rateLimits: {
        primary: { usedPercent: 2, windowDurationMins: 300, resetsAt: 1798000000 },
        secondary: { usedPercent: 19, windowDurationMins: 10080, resetsAt: 1798325803 },
      },
    },
  });

  assert.deepEqual(await readCodex({ PATH: bin }), {
    kind: 'ready',
    line: 'Codex is ready: 19 percent of its weekly limit is used, reset 2026-12-26T22:56Z',
  });
});

test('names the full window with the later reset even without a reached flag', async (t) => {
  const short = { usedPercent: 100, windowDurationMins: 300, resetsAt: 1798325803 };
  const week = { usedPercent: 19, windowDurationMins: 10080, resetsAt: 1798400000 };

  for (const rateLimits of [
    { primary: short, secondary: week, rateLimitReachedType: 'rateLimitReached' },
    { primary: week, secondary: short },
    { primary: short, secondary: { ...week, usedPercent: 100, resetsAt: 1798000000 } },
  ]) {
    const { bin } = makeCodex(t, { limits: { rateLimits } });

    assert.deepEqual(await readCodex({ PATH: bin }), {
      kind: 'blocked', line: "Codex's 5-hour limit is used up; it resets 2026-12-26T22:56Z",
    });
  }

  const rateLimits = { primary: { ...short, resetsAt: 1798000000 },
    secondary: { ...week, usedPercent: 100, resetsAt: 1798325803 } };
  const { bin } = makeCodex(t, { limits: { rateLimits } });

  assert.deepEqual(await readCodex({ PATH: bin }), {
    kind: 'blocked', line: "Codex's weekly limit is used up; it resets 2026-12-26T22:56Z",
  });
});

test('names the CLI to install when PATH holds no codex', async (t) => {
  assert.deepEqual(await readCodex({ PATH: makeTempDir(t) }), {
    kind: 'blocked',
    line: 'Codex is not installed; install the Codex CLI and run codex login',
  });
});

test('asks for a sign-in when signed out', async (t) => {
  const { bin } = makeCodex(t, { account: 'signed-out' });

  assert.deepEqual(await readCodex({ PATH: bin }), {
    kind: 'blocked', line: 'Codex is not signed in; run codex login',
  });
});

test('names the account kind that bills each call', async (t) => {
  const { bin } = makeCodex(t, { account: 'apiKey' });

  assert.deepEqual(await readCodex({ PATH: bin }), {
    kind: 'blocked',
    line: 'Codex is signed in with apiKey, which bills each call; the hybrid mode takes '
      + 'a ChatGPT sign-in: run codex login',
  });
});

test('names the reset of the primary window when the limit is reached', async (t) => {
  const { bin } = makeCodex(t, {
    limits: {
      ordinaryUsageAllowed: false,
      rateLimits: { primary: { usedPercent: 100, resetsAt: 1798325803 } },
    },
  });

  assert.deepEqual(await readCodex({ PATH: bin }), {
    kind: 'blocked', line: "Codex's weekly limit is used up; it resets 2026-12-26T22:56Z",
  });
});

test('reports a missing answer when the server gives no window', async (t) => {
  const { bin } = makeCodex(t, { limits: {} });

  assert.deepEqual(await readCodex({ PATH: bin }), {
    kind: 'blocked',
    line: 'Codex did not answer: missing weekly limit; run codex login status',
  });
});

test('stops a server that hangs past five seconds', { timeout: 7000 }, async (t) => {
  const { bin } = makeCodex(t, { delayMs: 30000 });

  assert.deepEqual(await readCodex({ PATH: bin }), {
    kind: 'blocked',
    line: 'Codex did not answer: timed out after 5 seconds; run codex login status',
  });
});
