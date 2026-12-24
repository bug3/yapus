import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { answerDoor } from '../../../hooks/codex/autonomia/afk/door/answer-door.ts';
import { prepareClaude } from '../../../hooks/codex/orchestra/hybrid/prepare-claude.ts';
import { doorReasons } from '../../../hooks/claude/autonomia/afk/door/door-reasons.ts';
import { guardReasons } from '../../../hooks/claude/autonomia/afk/guard/bash/guard-reasons.ts';
import { writeRunState } from '../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import {
  getAfkDirectory, IGNORE_ALL, IGNORE_FILE,
} from '../../../hooks/shared/afk/get-run-directory.ts';
import type { Fields } from '../../../hooks/shared/files/read-record.ts';
import { HYBRID } from '../../../hooks/shared/settings/hybrid/read-hybrid.ts';
import { writeSetting } from '../../../hooks/shared/settings/write-setting.ts';
import { runGit } from '../../helpers/run-git.ts';
import { getRunState } from '../../hooks/claude/shared/afk/helpers/make-afk-run.ts';
import {
  makeHook, makePlace, type Place, stateDir,
} from '../autonomia/hooks/helpers/make-place.ts';

const EVENT = 'PreToolUse';
const RESTRICTED = 'restricted/sample.txt';

function startRun(t: TestContext): Place {
  const place = makePlace(t);
  const { repo, home, session } = place;
  const restricted = join(repo, 'restricted');

  mkdirSync(restricted);
  writeFileSync(join(repo, RESTRICTED), 'fixture\n');
  runGit(['add', RESTRICTED], repo);
  runGit(['commit', '-qm', 'Add a guard fixture'], repo);
  symlinkSync(restricted, join(home, '.ssh'));
  const dataDir = stateDir(place);
  const run = getRunState(repo, session, new Date().toISOString());

  mkdirSync(run.runDirectory, { recursive: true });
  writeFileSync(join(getAfkDirectory(repo), IGNORE_FILE), IGNORE_ALL);
  writeRunState(dataDir, session, { ...run, pluginDataDir: dataDir });
  writeSetting({ dataDir, sessionId: session }, HYBRID, { choice: 'on', isGlobal: false });

  return place;
}

function startClaude(place: Place, args: Fields, initial = place.repo): Fields | undefined {
  const hook = makeHook(place, '', {
    cwd: initial, hook_event_name: EVENT, tool_name: 'mcp__yapus_orchestra__start',
    tool_use_id: 'call',
    tool_input: { role: 'claude', criteria: 'Check the change', ...args },
  });

  return answerDoor({ ...hook, initial, event: EVENT });
}

function credentialsDenial(path: string): Fields {
  const reason = guardReasons.skip(guardReasons.credentials.path(path));

  return { hookSpecificOutput: {
    hookEventName: EVENT, permissionDecision: 'deny',
    permissionDecisionReason: doorReasons.row(reason, 1),
  } };
}

test('AFK lets a Claude bug hunt read an ordinary change', (t) => {
  const place = startRun(t);

  writeFileSync(join(place.repo, 'tracked.txt'), 'changed\n');

  assert.equal(startClaude(place, { use: 'bug-hunt' }), undefined);
});

test('the hunt must match the diff the AFK guard read for this call', (t) => {
  const place = startRun(t);
  const args = { role: 'claude', use: 'bug-hunt', criteria: 'Check the change' };
  const request = {
    ...makeHook(place, '', {}), args, name: 'start', call: 'call', model: 'test', effort: 'high',
    mode: 'workspace-write', profile: place.home,
  };

  writeFileSync(join(place.repo, 'tracked.txt'), 'new work\n');
  assert.throws(() => prepareClaude(request), /AFK guard/);
  assert.equal(startClaude(place, args), undefined);
  assert.deepEqual(prepareClaude(request).change.paths, ['tracked.txt']);
  assert.throws(() => prepareClaude({ ...request, call: 'other' }), /AFK guard/);
  writeFileSync(join(place.repo, 'tracked.txt'), 'different contents\n');
  assert.throws(() => prepareClaude(request), /AFK guard/);
  writeFileSync(join(place.repo, RESTRICTED), 'unapproved change\n');
  assert.throws(() => prepareClaude(request), /AFK guard/);
});

test('the AFK door refuses a hunt with no tool call ID', (t) => {
  const place = startRun(t);
  const hook = makeHook(place, '', {
    hook_event_name: EVENT, tool_name: 'mcp__yapus_orchestra__start',
    tool_input: { role: 'claude', use: 'bug-hunt', criteria: 'Check the change' },
  });

  writeFileSync(join(place.repo, 'tracked.txt'), 'changed\n');
  assert.match(JSON.stringify(answerDoor({ ...hook, event: EVENT })), /cannot read the source/);
});

test('AFK refuses a Claude bug hunt when a rename starts in a protected place', (t) => {
  const place = startRun(t);

  runGit(['mv', RESTRICTED, 'moved.txt'], place.repo);
  mkdirSync(join(place.repo, 'restricted'), { recursive: true });

  assert.deepEqual(startClaude(place, { use: 'bug-hunt' }),
    credentialsDenial(join(place.repo, RESTRICTED)));
});

test('AFK refuses a rename into a protected place in a bug hunt from its base', (t) => {
  const place = startRun(t);
  const base = runGit(['rev-parse', 'HEAD'], place.repo).trim();
  const subdirectory = join(place.repo, 'nested');
  const destination = 'restricted/moved.txt';

  mkdirSync(subdirectory);
  runGit(['mv', 'tracked.txt', destination], place.repo);
  runGit(['commit', '-qm', 'Move the tracked file'], place.repo);

  assert.deepEqual(startClaude(place, { use: 'bug-hunt', base }, subdirectory),
    credentialsDenial(join(place.repo, destination)));
});

test('AFK judges all named Claude sources from the root of a checkout', (t) => {
  const place = startRun(t);
  const subdirectory = join(place.repo, 'nested');

  mkdirSync(subdirectory);

  assert.deepEqual(startClaude(place, {
    use: 'discussion-reader', paths: ['tracked.txt', RESTRICTED],
  }, subdirectory), credentialsDenial(join(place.repo, RESTRICTED)));
});

test('AFK refuses a Claude bug hunt when the diff scope is incomplete', (t) => {
  const place = startRun(t);

  writeFileSync(join(place.repo, 'tracked.txt'), 'changed\n');
  writeFileSync(join(place.repo, 'untracked.txt'), 'outside the diff\n');

  assert.match(JSON.stringify(startClaude(place, { use: 'bug-hunt' })),
    /"permissionDecision":"deny".*cannot read the source scope for this Orchestra task/u);
});

test('AFK refuses a Claude task when its named scope cannot be read', (t) => {
  const place = startRun(t);

  assert.match(JSON.stringify(startClaude(place, { use: 'hands', paths: ['tracked.txt', 1] })),
    /"permissionDecision":"deny".*cannot read the source scope for this Orchestra task/u);
});
