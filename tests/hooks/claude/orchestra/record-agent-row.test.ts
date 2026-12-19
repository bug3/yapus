import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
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

test('creates no file when the path of a missing record is read', (t) => {
  const dataDir = makeTempDir(t);

  assert.equal(getAgentsPath(dataDir), join(dataDir, 'global', 'orchestra', 'agents.jsonl'));
  assert.equal(existsSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl')), false);
});
