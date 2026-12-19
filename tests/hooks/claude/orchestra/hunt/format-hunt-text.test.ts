import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  formatHuntText,
  HUNT_TEXT_PATH,
  NOT_GIVEN,
} from '../../../../../hooks/claude/orchestra/hunt/format-hunt-text.ts';

const RUN_SH = join(import.meta.dirname, '..', '..', '..', '..', '..', 'hooks', 'run.sh');
const TEMPLATE = readFileSync(HUNT_TEXT_PATH, 'utf8');
const TARGET = {
  dataDir: '/home/person/.claude/plugins/data/orchestra-yapus',
  sessionId: '0f3c2a9e-6b1d-4c7a-9e2f-5d8b1a7c3e40',
  projectRoot: '/home/person/work/app',
};

test('puts the count command of the session in place of the placeholder', () => {
  const command = `\`bash ${ RUN_SH } claude/orchestra/hunt/count ${ TARGET.dataDir } `
    + `${ TARGET.sessionId } ${ TARGET.projectRoot }\``;

  assert.deepEqual(formatHuntText(TARGET), {
    kind: 'text',
    text: TEMPLATE.replace('{command}', command),
  });
});

test('quotes a path with a space and keeps a placeholder or a $ inside it', () => {
  const projectRoot = '/home/person/my {command} $&';
  const hunt = formatHuntText({ ...TARGET, projectRoot });

  assert.equal(hunt.kind, 'text');
  assert.ok(hunt.text.includes(` '${ projectRoot }'\``));
  assert.ok(!hunt.text.includes('{command} claude'));
});

for (const [name, change] of [
  ['the data dir', { dataDir: '/data\n/other' }],
  ['the project directory', { projectRoot: '/work\u2028/other' }],
] as const) {
  test(`gives no text when ${ name } holds a line break`, () => {
    assert.deepEqual(formatHuntText({ ...TARGET, ...change }), {
      kind: 'failure',
      detail: `${ name } holds a line break; ${ NOT_GIVEN }`,
    });
  });
}

test('names a round folder under the plan\'s path in the scratchpad in each brief', () => {
  assert.ok(TEMPLATE.includes('`<the session\'s scratchpad directory>/'
    + '<the plan\'s path below .yapus/plans>/reviews/<round>/bug-hunter/<n>.json`'));
  assert.doesNotMatch(TEMPLATE, /review_bug-hunter/u);
});

test('moves the round\'s findings folder from the scratchpad into the plan\'s reviews', () => {
  assert.match(TEMPLATE, /create the plan's `reviews\/<round>\/` with `mkdir -p`/u);
  assert.match(TEMPLATE, /move that `bug-hunter\/` folder into it with `mv -n`/u);
});

test('holds one placeholder and names no count limit, no number of agents, no rule id', () => {
  assert.equal(TEMPLATE.split('{command}').length, 2);
  assert.doesNotMatch(TEMPLATE, /\d{3}|\btwo\b/u);
  assert.doesNotMatch(TEMPLATE, /^## [A-Z]+-\d+\./mu);
});
