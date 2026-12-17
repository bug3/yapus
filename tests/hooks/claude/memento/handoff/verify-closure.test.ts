import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  verifyClosure,
} from '../../../../../hooks/claude/memento/handoff/verify-closure.ts';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';

const SESSION = 's1';
const ROW = { time: '2026-12-17T10:00:00.000Z', sessionId: SESSION, subject: 'orchestra:builder' };
// A background writer that was launched and returned DONE.
const CLOSED_WRITER = [
  { ...ROW, hook: 'launch', allowed: true, reason: '', description: 'build', toolUseId: 't1' },
  { ...ROW, hook: 'end', toolUseId: 't1', agentId: 'a1', status: 'async_launched', capped: false },
  { ...ROW, hook: 'return', allowed: true, reason: '', agentId: 'a1', status: 'DONE', length: 4 },
].map((row) => JSON.stringify(row)).join('\n');
// The row of the writer's resume, cut short as by a write that did not end.
const CUT_RESUME = `{"time":"${ ROW.time }","hook":"resume","sessionId":"${ SESSION }","agen`;
// A launch row as the record held it before 2026-10-24, with no description,
// which the row reader no longer reads.
const OLDER_LAUNCH = JSON.stringify({
  time: '2026-10-20T10:00:00.000Z',
  hook: 'launch',
  sessionId: 's0',
  subject: 'providens:deacon',
  allowed: true,
  reason: '',
});

test('passes a session whose background writer returned', (t) => {
  const directory = makeAgents(t, `${ CLOSED_WRITER }\n`);

  assert.doesNotThrow(() => {
    verifyClosure(directory, SESSION);
  });
});

test('refuses a session with damaged rows after its first row, naming each line', (t) => {
  const directory = makeAgents(t, `${ CLOSED_WRITER }\n${ CUT_RESUME }\n{\n`);

  assert.throws(() => {
    verifyClosure(directory, SESSION);
  }, {
    message: 'Damaged agent rows after this session\'s first row in '
      + `${ join(directory, 'agents.jsonl') }: line 4, line 5. Check that no subagent of this `
      + 'session still runs, remove those lines and retry',
  });
});

test('passes a session whose record holds a damaged line before its first row', (t) => {
  const directory = makeAgents(t, `${ CUT_RESUME }\n${ CLOSED_WRITER }\n`);

  assert.doesNotThrow(() => {
    verifyClosure(directory, SESSION);
  });
});

test('passes a session whose record holds a row of an older form before its first row', (t) => {
  const directory = makeAgents(t, `${ OLDER_LAUNCH }\n${ CLOSED_WRITER }\n`);

  assert.doesNotThrow(() => {
    verifyClosure(directory, SESSION);
  });
});

// A state directory whose agent record holds the text.
function makeAgents(t: TestContext, text: string): string {
  const directory = makeTempDir(t);

  writeFileSync(join(directory, 'agents.jsonl'), text);

  return directory;
}
