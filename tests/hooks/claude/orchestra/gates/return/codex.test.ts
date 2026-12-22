import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import {
  getReturnVerdict,
} from '../../../../../../hooks/claude/orchestra/gates/return/get-return-verdict.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const TEXT = 'DONE\nnone\nThe answer\njob: a1';
const AGAIN = {
  kind: 'repeat',
  detail: 'Codex has not ended: run the command of your start context again and return '
    + 'what it prints at last',
} as const;
const THIRD = {
  kind: 'repeat',
  detail: 'return exactly this text and nothing else:\nBLOCKED\nnone\nCodex gave no answer',
} as const;
const PASS = { kind: 'pass' } as const;

function setup(t: TestContext) {
  const projectRoot = makeTempDir(t);
  const dataDir = makeTempDir(t);
  const directory = join(projectRoot, '.yapus', 'hybrid', 's1', 'a1');
  const fields = { session_id: 's1', agent_id: 'a1', agent_type: 'orchestra:codex' };

  mkdirSync(directory, { recursive: true });
  writeFileSync(join(projectRoot, 'agent-a1.meta.json'), '{"inWorkflowRun":true}');

  function judge(extra: Readonly<Record<string, string>>) {
    const stdinText = JSON.stringify({ ...fields, ...extra });

    return getReturnVerdict({ dataDir, projectRoot, stdinText, time: 't' });
  }

  return {
    session: (message: string) => judge({
      last_assistant_message: message, agent_transcript_path: join(projectRoot, 'agent.jsonl'),
    }),
    transcript: (lines: readonly object[]) => {
      writeFileSync(join(projectRoot, 'agent.jsonl'), lines.map((line) => JSON.stringify(line))
        .join('\n'));
    },
    workflow: () => judge({ agent_transcript_path: join(projectRoot, 'agent-a1.jsonl') }),
    reader: () => judge({ agent_type: 'orchestra:reader', last_assistant_message: 'DONE' }),
    start: () => {
      writeFileSync(join(directory, 'job.json'), '{}');
    },
    end: (endedAt = 't', kind = 'answered') => {
      writeFileSync(join(directory, 'result.json'), JSON.stringify({
        kind, text: TEXT, status: 'DONE', verdict: 'none', endedAt,
      }));
    },
    log: () => readFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), 'utf8'),
  };
}

test('passes the stored return trimmed and sends back another with the whole text', (t) => {
  const { session, end } = setup(t);

  end();
  assert.deepEqual(session('wrong'), {
    kind: 'repeat', detail: `return exactly this text and nothing else:\n${ TEXT }`,
  });
  assert.deepEqual(session(`  ${ TEXT }\n`), PASS);
});

test('passes a workflow stop without a message once the job ends', (t) => {
  const { workflow, end } = setup(t);

  end();
  assert.deepEqual(workflow(), PASS);
});

test('sends back a missing and a running job, asks for BLOCKED third and passes fourth', (t) => {
  const { session, start, log } = setup(t);

  assert.deepEqual(session('wrong'), AGAIN);
  start();
  assert.deepEqual(session('wrong'), AGAIN);
  assert.deepEqual(session('wrong'), THIRD);
  assert.deepEqual(session('wrong'), PASS);
  assert.match(log(), /"allowed":true,"reason":"not the stored text"/u);
});

test('limits a workflow with a missing then running job to three send-backs', (t) => {
  const { workflow, start, log } = setup(t);

  assert.deepEqual(workflow(), AGAIN);
  start();
  assert.deepEqual(workflow(), AGAIN);
  assert.deepEqual(workflow(), THIRD);
  assert.deepEqual(workflow(), PASS);
  assert.match(log(), /"allowed":true,"reason":"not the stored text"/u);
});

test('asks for the stored text even on the third try and passes a fourth mismatch', (t) => {
  const { session, end } = setup(t);
  const repeat = {
    kind: 'repeat', detail: `return exactly this text and nothing else:\n${ TEXT }`,
  };

  end();
  assert.deepEqual(session('wrong'), repeat);
  assert.deepEqual(session('wrong'), repeat);
  assert.deepEqual(session('wrong'), repeat);
  assert.deepEqual(session('wrong'), PASS);
});

test('counts the send-backs anew once the stored text has passed', (t) => {
  const { session, end } = setup(t);

  end();

  const repeat = session('wrong');

  session('wrong');
  session('wrong');
  assert.deepEqual(session(TEXT), PASS);
  assert.deepEqual(session('wrong'), repeat);
});

test('leaves a reader with the same id alone', (t) => {
  const { reader, start } = setup(t);

  start();
  assert.deepEqual(reader(), PASS);
});

test('asks for a new launch after a second question, and not after hook feedback', (t) => {
  const { session, end, transcript } = setup(t);
  const later = { type: 'user', timestamp: '2026-12-22T01:16:49.307Z', isMeta: true } as const;
  const feedback = { ...later, message: { content: 'Stop hook feedback:\nreturn exactly' } };
  // As Claude Code 2.1.354 records a SendMessage to a subagent.
  const sent = {
    ...later, origin: { kind: 'coordinator' },
    message: { content: 'The coordinator sent a message while you were working:\nAnd 2 + 2?' },
  };

  end('2026-12-22T01:16:45.736Z');
  transcript([feedback, { ...sent, timestamp: '2026-12-22T01:16:40.000Z' }]);
  assert.deepEqual(session(TEXT), PASS);

  transcript([feedback, sent]);

  const verdict = session(TEXT);

  assert.ok(verdict.kind === 'repeat');
  assert.match(verdict.detail, /BLOCKED\nnone\nThis agent carried one brief; its answer stands in/u);
  assert.deepEqual(session(verdict.detail.slice(verdict.detail.indexOf('BLOCKED'))), PASS);

  end('2026-12-22T01:16:45.736Z', 'refused');

  const refused = session(TEXT);

  assert.ok(refused.kind === 'repeat');
  assert.match(refused.detail, /brought no answer\. Launch a new orchestra:codex with the whole/u);
  assert.doesNotMatch(refused.detail, /answer\.md/u);
});
