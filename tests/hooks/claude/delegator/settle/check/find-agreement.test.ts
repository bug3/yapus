import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  findAgreement,
} from '../../../../../../hooks/claude/delegator/settle/check/find-agreement.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const TOPIC = 'autonomous-work_discussion-mode';
const TIME = '2027-01-15T10:00:00.000Z';

function plansOf(projectRoot: string): string {
  return join(projectRoot, '.yapus', 'plans');
}

function makeTopic(projectRoot: string, month: string, topic = TOPIC): void {
  mkdirSync(join(plansOf(projectRoot), month, topic), { recursive: true });
}

function pathIn(projectRoot: string, month: string): { kind: 'path'; path: string } {
  return { kind: 'path', path: join(plansOf(projectRoot), month, TOPIC, 'agreement.md') };
}

test('finds the agreement in the newest month that holds the topic', (t) => {
  const projectRoot = makeTempDir(t);

  makeTopic(projectRoot, '2026-11');
  makeTopic(projectRoot, '2026-12');

  assert.deepEqual(findAgreement(projectRoot, TOPIC, TIME), pathIn(projectRoot, '2026-12'));
});

test('passes over a newer month that does not hold the topic', (t) => {
  const projectRoot = makeTempDir(t);

  makeTopic(projectRoot, '2026-11');
  makeTopic(projectRoot, '2026-12', 'other-topic');

  assert.deepEqual(findAgreement(projectRoot, TOPIC, TIME), pathIn(projectRoot, '2026-11'));
});

test('finds the topic directory before its agreement is written', (t) => {
  const projectRoot = makeTempDir(t);

  makeTopic(projectRoot, '2026-10');

  assert.deepEqual(findAgreement(projectRoot, TOPIC, TIME), pathIn(projectRoot, '2026-10'));
});

test('names the path under the UTC month of the time when no month holds the topic', (t) => {
  const projectRoot = makeTempDir(t);

  makeTopic(projectRoot, '2026-12', 'other-topic');

  assert.deepEqual(
    findAgreement(projectRoot, TOPIC, '2026-12-31T23:30:00.000-01:00'),
    pathIn(projectRoot, '2027-01'),
  );
});

test('names the path under the month of the time with no plans directory', (t) => {
  const projectRoot = makeTempDir(t);

  assert.deepEqual(findAgreement(projectRoot, TOPIC, TIME), pathIn(projectRoot, '2027-01'));
});

test('takes no file named as the topic for its directory', (t) => {
  const projectRoot = makeTempDir(t);

  mkdirSync(join(plansOf(projectRoot), '2026-12'), { recursive: true });
  writeFileSync(join(plansOf(projectRoot), '2026-12', TOPIC), 'not a directory\n');

  assert.deepEqual(findAgreement(projectRoot, TOPIC, TIME), pathIn(projectRoot, '2027-01'));
});

test('takes no directory outside the month form for a month', (t) => {
  const projectRoot = makeTempDir(t);

  makeTopic(projectRoot, 'archive');

  assert.deepEqual(findAgreement(projectRoot, TOPIC, TIME), pathIn(projectRoot, '2027-01'));
});

test('takes no link named as a month for a month', (t) => {
  const projectRoot = makeTempDir(t);
  const elsewhere = makeTempDir(t);

  mkdirSync(join(elsewhere, TOPIC));
  mkdirSync(plansOf(projectRoot), { recursive: true });
  symlinkSync(elsewhere, join(plansOf(projectRoot), '2026-11'));

  assert.deepEqual(findAgreement(projectRoot, TOPIC, TIME), pathIn(projectRoot, '2027-01'));
});

test('takes no link named as the topic for its directory', (t) => {
  const projectRoot = makeTempDir(t);
  const elsewhere = makeTempDir(t);

  mkdirSync(join(plansOf(projectRoot), '2026-10'), { recursive: true });
  symlinkSync(elsewhere, join(plansOf(projectRoot), '2026-10', TOPIC));

  assert.deepEqual(findAgreement(projectRoot, TOPIC, TIME), pathIn(projectRoot, '2027-01'));
});

test('gives a failure for a plans directory it cannot read', (t) => {
  const projectRoot = makeTempDir(t);

  mkdirSync(join(projectRoot, '.yapus'));
  writeFileSync(plansOf(projectRoot), 'a file\n');

  assert.deepEqual(findAgreement(projectRoot, TOPIC, TIME), {
    kind: 'failure',
    detail: `cannot read ${ plansOf(projectRoot) }: ENOTDIR: not a directory, scandir `
      + `'${ plansOf(projectRoot) }'`,
  });
});
