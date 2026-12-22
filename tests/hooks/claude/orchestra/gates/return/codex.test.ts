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
    session: (message: string) => judge({ last_assistant_message: message }),
    workflow: () => judge({ agent_transcript_path: join(projectRoot, 'agent-a1.jsonl') }),
    reader: () => judge({ agent_type: 'orchestra:reader', last_assistant_message: 'DONE' }),
    start: () => {
      writeFileSync(join(directory, 'job.json'), '{}');
    },
    end: () => {
      writeFileSync(join(directory, 'result.json'), JSON.stringify({
        kind: 'answered', text: TEXT, status: 'DONE', verdict: 'none', endedAt: 't',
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

test('leaves a reader with the same id alone', (t) => {
  const { reader, start } = setup(t);

  start();
  assert.deepEqual(reader(), PASS);
});
