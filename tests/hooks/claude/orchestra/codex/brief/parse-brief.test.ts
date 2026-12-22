import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseBrief } from '../../../../../../hooks/claude/orchestra/codex/brief/parse-brief.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const ROOT = import.meta.dirname;

test('uses the defaults and keeps a header inside the question', () => {
  assert.deepEqual(parseBrief('Why?\naccess: write', ROOT), {
    brief: {
      access: 'read', use: 'other', folder: ROOT, effort: 'high', model: 'gpt-6.3-astra',
      question: 'Why?\naccess: write',
    },
  });
});

test('takes the headers in any order and a worktree for write access', (t) => {
  const folder = makeTempDir(t);
  const text = `model: gpt-6.2-a\neffort: xhigh\nfolder: ${ folder }\naccess: write\nuse: a-2\nGo`;

  assert.deepEqual(parseBrief(text, ROOT), {
    brief: { access: 'write', use: 'a-2', folder, effort: 'xhigh', model: 'gpt-6.2-a',
      question: 'Go' },
  });
});

test('reads the UTF-16 units of a sealed web question', () => {
  assert.deepEqual(parseBrief('access: web\neffort: medium\nsealed: 0130d83dde00003f', ROOT), {
    brief: {
      access: 'web', effort: 'medium', use: 'other', model: 'gpt-6.3-astra', folder: ROOT,
      question: 'İ😀?',
    },
  });
});

test('accepts low effort and an explicit read folder', (t) => {
  const folder = makeTempDir(t);

  assert.deepEqual(parseBrief(`folder: ${ folder }\naccess: read\neffort: low\nGo`, ROOT), {
    brief: { access: 'read', effort: 'low', use: 'other', model: 'gpt-6.3-astra', folder,
      question: 'Go' },
  });
});

test('names the key and wrong value of an unsealed header', () => {
  assert.match(refusal('use: 2abc\nGo'), /use: 2abc/);
  assert.match(refusal(`use: ${ 'a'.repeat(41) }\nGo`), /use: a{41}/);
  assert.match(refusal('access: edit\nGo'), /access: edit/);
  assert.match(refusal('effort: fast\nGo'), /effort: fast/);
  assert.match(refusal('model: gpt-X\nGo'), /model: gpt-X/);
  assert.match(refusal('folder: relative\nGo'), /folder: relative/);
  assert.match(refusal(`folder: ${ join(ROOT, 'missing') }\nGo`), /folder: .*missing/);
  assert.match(refusal(`folder: ${ import.meta.filename }\nGo`), /folder: .*\.ts/);
  assert.match(refusal(`access: web\nfolder: ${ ROOT }\nGo`), /folder: .*web/);
});

test('asks for a worktree for write with no folder or the project itself', () => {
  assert.match(refusal('access: write\nGo'), /folder.*worktree/);
  assert.match(refusal(`access: write\nfolder: ${ ROOT }/.\nGo`), /folder.*worktree/);
});

test('refuses an empty question', () => {
  assert.match(refusal('effort: high\n\n'), /question/);
});

test('refuses a wrong sealed brief without showing the values', () => {
  const errors = [
    refusal('sealed: 0A12'), refusal('sealed: 123'), refusal('sealed: 0061\nMARK'),
    refusal('effort: MARK\nsealed: 0061'),
  ];

  assert.match(errors.join('\n'), /^sealed.*\nsealed.*\nsealed.*\neffort/u);
  assert.doesNotMatch(errors.join('\n'), /0A12|123|0061|MARK/u);
});

function refusal(text: string): string {
  const parsed = parseBrief(text, ROOT);

  assert.ok('refusal' in parsed);

  return parsed.refusal;
}
