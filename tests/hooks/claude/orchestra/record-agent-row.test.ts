import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  getAgentsPath,
  recordAgentRow,
  type ResumeRow,
  type ReturnRow,
} from '../../../../hooks/claude/orchestra/record-agent-row.ts';
import { makeTempDir } from '../../../helpers/make-temp-dir.ts';

const RETURN: ReturnRow = {
  time: 't',
  hook: 'return',
  sessionId: 's',
  subject: 'orchestra:reader',
  allowed: true,
  reason: '',
  agentId: 'a1',
  status: 'DONE',
  verdict: undefined,
  length: 4,
  turns: undefined,
  toolUses: undefined,
  tokens: undefined,
  durationMs: undefined,
  model: undefined,
};
const RETURN_LINE = '{"time":"t","hook":"return","sessionId":"s","subject":"orchestra:reader",'
  + '"allowed":true,"reason":"","agentId":"a1","status":"DONE","length":4}\n';
// Rows of the record under its old name, a torn last line among them.
const OLD_ROWS = '{"time":"t0","hook":"resume","sessionId":"s","agentId":"a0","toolUseId":"u"}\n'
  + '{"time":"t1","hook":"re';

test('appends each row as one JSON line, creating the directory', (t) => {
  const dataDir = join(makeTempDir(t), 'data');

  recordAgentRow(dataDir, RETURN);
  recordAgentRow(dataDir, { ...RETURN, allowed: false, reason: 'r' });

  assert.equal(
    readFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), 'utf8'),
    '{"time":"t","hook":"return","sessionId":"s","subject":"orchestra:reader","allowed":true,'
      + '"reason":"","agentId":"a1","status":"DONE","length":4}\n'
      + '{"time":"t","hook":"return","sessionId":"s","subject":"orchestra:reader","allowed":false,'
      + '"reason":"r","agentId":"a1","status":"DONE","length":4}\n',
  );
});

test('appends a resume row as one JSON line', (t) => {
  const dataDir = makeTempDir(t);
  const resume: ResumeRow = {
    time: 't',
    hook: 'resume',
    sessionId: 's',
    agentId: 'a1',
    toolUseId: 'toolu_1',
  };

  recordAgentRow(dataDir, resume);

  assert.equal(
    readFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), 'utf8'),
    '{"time":"t","hook":"resume","sessionId":"s","agentId":"a1","toolUseId":"toolu_1"}\n',
  );
});

test('renames a record under its old name byte for byte before the first write', (t) => {
  const dataDir = makeTempDir(t);

  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'decisions.jsonl'), OLD_ROWS);
  recordAgentRow(dataDir, RETURN);

  assert.deepEqual(
    [
      readFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), 'utf8'),
      existsSync(join(dataDir, 'global', 'orchestra', 'decisions.jsonl')),
    ],
    [`${ OLD_ROWS }${ RETURN_LINE }`, false],
  );
});

test('renames a record under its old name byte for byte when its path is read', (t) => {
  const dataDir = makeTempDir(t);

  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'decisions.jsonl'), OLD_ROWS);

  assert.equal(getAgentsPath(dataDir), join(dataDir, 'global', 'orchestra', 'agents.jsonl'));
  assert.deepEqual(
    [
      readFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), 'utf8'),
      existsSync(join(dataDir, 'global', 'orchestra', 'decisions.jsonl')),
    ],
    [OLD_ROWS, false],
  );
});

test('moves neither file when the record is under both names', (t) => {
  const dataDir = makeTempDir(t);

  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'decisions.jsonl'), OLD_ROWS);
  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), RETURN_LINE);
  recordAgentRow(dataDir, RETURN);

  assert.deepEqual(
    [
      readFileSync(join(dataDir, 'global', 'orchestra', 'decisions.jsonl'), 'utf8'),
      readFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), 'utf8'),
    ],
    [OLD_ROWS, `${ RETURN_LINE }${ RETURN_LINE }`],
  );
});

test('creates no file when the path of a missing record is read', (t) => {
  const dataDir = makeTempDir(t);

  assert.equal(getAgentsPath(dataDir), join(dataDir, 'global', 'orchestra', 'agents.jsonl'));
  assert.deepEqual(
    [
      existsSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl')),
      existsSync(join(dataDir, 'global', 'orchestra', 'decisions.jsonl')),
    ],
    [false, false],
  );
});

test('writes to the new name and leaves an old record the link refuses', (t) => {
  const dataDir = makeTempDir(t);

  mkdirSync(join(dataDir, 'global', 'orchestra', 'decisions.jsonl'), { recursive: true });
  recordAgentRow(dataDir, RETURN);

  assert.deepEqual(
    [
      readFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), 'utf8'),
      statSync(join(dataDir, 'global', 'orchestra', 'decisions.jsonl')).isDirectory(),
    ],
    [RETURN_LINE, true],
  );
});
