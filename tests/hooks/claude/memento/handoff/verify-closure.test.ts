import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  RETURN_TYPES,
  verifyClosure,
} from '../../../../../hooks/claude/memento/handoff/verify-closure.ts';
import { getAgentsPath } from '../../../../../hooks/claude/orchestra/record-agent-row.ts';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..', '..', '..');
const SESSION = 's1';
const ROW = { time: '2026-12-17T10:00:00.000Z', sessionId: SESSION, subject: 'orchestra:builder' };
// A background writer that was launched and returned DONE.
const CLOSED_WRITER = [
  { ...ROW, hook: 'launch', allowed: true, reason: '', description: 'build', toolUseId: 't1' },
  { ...ROW, hook: 'end', toolUseId: 't1', agentId: 'a1', status: 'async_launched', capped: false },
  { ...ROW, hook: 'return', allowed: true, reason: '', agentId: 'a1', status: 'DONE', length: 4 },
].map((row) => JSON.stringify(row)).join('\n');
// A row cut short, as by a write that did not end, has no line break, so the
// row appended after it stands on its line; only the last line of a record is
// a cut row alone. The head of this session's resume row:
const CUT_RESUME = `{"time":"${ ROW.time }","hook":"resume","sessionId":"${ SESSION }","agen`;
// The head of a resume row of another session, cut in the same place.
const CUT_OTHER = `{"time":"${ ROW.time }","hook":"resume","sessionId":"s2","agen`;
// The head of a resume row of a session whose id starts with this session's.
const CUT_LONGER = `{"time":"${ ROW.time }","hook":"resume","sessionId":"${ SESSION }0","agen`;
// The head of this session's resume row, cut inside its session id.
const CUT_ID = `{"time":"${ ROW.time }","hook":"resume","sessionId":"${ SESSION.slice(0, 1) }`;
// The head of a return row of another session whose status is a brace, as
// of a return that opens with a JSON block, cut after that value.
const CUT_BRACE = `{"time":"${ ROW.time }","hook":"return","sessionId":"s2","status":"{","ver`;
// A resume row a session wrote whole, whose id this session's id starts with.
const SHORTER_RESUME = JSON.stringify({
  time: ROW.time, hook: 'resume', sessionId: SESSION.slice(0, 1), agentId: 'a3', toolUseId: 't3',
});
// A row cut before the key of its session.
const CUT_HEAD = '{"time":"2026-12-17T10';
// A resume row another session wrote whole.
const OTHER_RESUME = JSON.stringify({
  time: ROW.time, hook: 'resume', sessionId: 's2', agentId: 'a2', toolUseId: 't2',
});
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

test('passes a session whose agent of another plugin left no return, naming its type', (t) => {
  const directory = makeAgents(t, `${ CLOSED_WRITER }\n${ writeEnd('claude-code-guide') }\n`);

  assert.deepEqual(verifyClosure(directory, SESSION), ['claude-code-guide']);
});

test('refuses a session whose own background agent has not returned, naming it', (t) => {
  const directory = makeAgents(t, `${ CLOSED_WRITER }\n${ writeEnd('orchestra:builder') }\n`);

  assert.throws(() => {
    verifyClosure(directory, SESSION);
  }, {
    message: 'orchestra:builder a2 has left no return; wait for it or, when it has ended without '
      + `one, as at its turn limit, remove line 4 of ${ getAgentsPath(directory) } while no other `
      + 'session of that directory runs, then retry',
  });
});

test('refuses a session whose agent returned with no status word, with a way out', (t) => {
  const allowed = { ...ROW, allowed: true, reason: '' };
  const launch = { ...allowed, hook: 'launch', description: 'build', toolUseId: 't2' };
  const returned = { ...allowed, hook: 'return', agentId: 'a2', status: 'Waiting', length: 9 };
  const directory = makeAgents(t, [
    CLOSED_WRITER,
    JSON.stringify(launch),
    writeEnd('orchestra:builder'),
    JSON.stringify(returned),
    '',
  ].join('\n'));

  assert.throws(() => {
    verifyClosure(directory, SESSION);
  }, {
    message: 'orchestra:builder a2 returned with none of DONE, PARTIAL, QUESTIONS, BLOCKED, so '
      + 'it may still wait for something; ask it for its result or, when it does not run, '
      + `remove line 4 and 5 of ${ getAgentsPath(directory) } while no other session of that `
      + 'directory runs, then retry',
  });
});

test('refuses a session whose launch left no end row, with a way out', (t) => {
  const launch = JSON.stringify({
    ...ROW, hook: 'launch', allowed: true, reason: '', description: 'build', toolUseId: 't2',
  });
  const directory = makeAgents(t, `${ CLOSED_WRITER }\n${ launch }\n`);

  assert.throws(() => {
    verifyClosure(directory, SESSION);
  }, {
    message: 'the launch of orchestra:builder left no end; check that it does not run, remove '
      + `line 4 of ${ getAgentsPath(directory) } while no other session of that directory `
      + 'runs, then retry',
  });
});

test('names the types whose return the hooks of orchestra record', () => {
  const text = readFileSync(join(ROOT, 'plugins', 'orchestra', 'hooks', 'hooks.json'), 'utf8');

  assert.ok(text.includes(`"matcher": ${ JSON.stringify(RETURN_TYPES.source) }`));
});

test('refuses a session with damaged rows after its first row, naming each line', (t) => {
  const directory = makeAgents(
    t,
    `${ CLOSED_WRITER }\n${ CUT_RESUME }${ OTHER_RESUME }\n${ CUT_HEAD }`,
  );

  assert.throws(() => {
    verifyClosure(directory, SESSION);
  }, { message: getRefusal(directory, 'line 4, line 5') });
});

test('refuses a session whose cut row stands before its first row that can be read', (t) => {
  const directory = makeAgents(t, `${ OTHER_RESUME }\n${ CUT_RESUME }${ CLOSED_WRITER }\n`);

  assert.throws(() => {
    verifyClosure(directory, SESSION);
  }, { message: getRefusal(directory, 'line 2') });
});

test('refuses a session whose cut row is its only row', (t) => {
  const directory = makeAgents(t, `${ OTHER_RESUME }\n${ CUT_RESUME }`);

  assert.throws(() => {
    verifyClosure(directory, SESSION);
  }, { message: getRefusal(directory, 'line 2') });
});

test('refuses a session whose only row was cut inside its session id', (t) => {
  const directory = makeAgents(t, `${ CUT_ID }${ OTHER_RESUME }\n`);

  assert.throws(() => {
    verifyClosure(directory, SESSION);
  }, { message: getRefusal(directory, 'line 1') });
});

test('refuses a session after whose first row a row was cut before its session key', (t) => {
  const directory = makeAgents(t, `${ CLOSED_WRITER }\n${ CUT_HEAD }${ OTHER_RESUME }\n`);

  assert.throws(() => {
    verifyClosure(directory, SESSION);
  }, { message: getRefusal(directory, 'line 4') });
});

test('passes a session after whose first row a cut row of another session stands', (t) => {
  const directory = makeAgents(t, `${ CLOSED_WRITER }\n${ CUT_OTHER }${ OTHER_RESUME }\n`);

  assert.doesNotThrow(() => {
    verifyClosure(directory, SESSION);
  });
});

test('passes a session beside the cut row of a session whose id starts with its own', (t) => {
  const directory = makeAgents(t, `${ CLOSED_WRITER }\n${ CUT_LONGER }${ OTHER_RESUME }\n`);

  assert.doesNotThrow(() => {
    verifyClosure(directory, SESSION);
  });
});

test('passes a session beside another\'s cut row that holds a value ending in a brace', (t) => {
  const directory = makeAgents(t, `${ CLOSED_WRITER }\n${ CUT_BRACE }${ OTHER_RESUME }\n`);

  assert.doesNotThrow(() => {
    verifyClosure(directory, SESSION);
  });
});

test('passes a session beside the whole row of a session whose id its own starts with', (t) => {
  const directory = makeAgents(t, `${ CLOSED_WRITER }\n${ CUT_OTHER }${ SHORTER_RESUME }\n`);

  assert.doesNotThrow(() => {
    verifyClosure(directory, SESSION);
  });
});

test('passes a session with no row in a record that holds damaged lines of others', (t) => {
  const directory = makeAgents(
    t,
    `${ OTHER_RESUME }\n${ CUT_OTHER }${ OTHER_RESUME }\n${ CUT_HEAD }`,
  );

  assert.doesNotThrow(() => {
    verifyClosure(directory, SESSION);
  });
});

test('passes a session before whose first row a row was cut before its session key', (t) => {
  const directory = makeAgents(t, `${ CUT_HEAD }${ OTHER_RESUME }\n${ CLOSED_WRITER }\n`);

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

// The end row of a background subagent of the type, which left no return row.
function writeEnd(subject: string): string {
  return JSON.stringify({
    ...ROW,
    subject,
    hook: 'end',
    toolUseId: 't2',
    agentId: 'a2',
    status: 'async_launched',
    capped: false,
  });
}

// A state directory whose agent record holds the text.
function makeAgents(t: TestContext, text: string): string {
  const directory = makeTempDir(t);

  mkdirSync(join(directory, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(directory, 'global', 'orchestra', 'agents.jsonl'), text);

  return directory;
}

// The refusal that names the lines of the directory's agent record.
function getRefusal(directory: string, lines: string): string {
  const path = join(directory, 'global', 'orchestra', 'agents.jsonl');

  return `Damaged agent rows that may be this session's in ${ path }: ${
    lines }. Check that no subagent of this session still runs, remove those lines while no `
    + 'other session of that directory runs, and retry';
}
