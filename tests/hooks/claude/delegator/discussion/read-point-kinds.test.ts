import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  readPointKinds,
} from '../../../../../hooks/claude/delegator/discussion/read-point-kinds.ts';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';

const SHAPE_FAILURE = 'does not hold an array of kinds with an id, a text and an evidence flag';

test('reads the shipped kinds in their order, evidence only for finish', () => {
  assert.deepEqual(readPointKinds(), {
    kind: 'kinds',
    kinds: [
      {
        id: 'finish',
        text:
          'Where the work ends and what shows it: each finish line with its evidence, a command or what the person will see.',
        evidence: true,
      },
      {
        id: 'out',
        text: 'What stays out of the work, and the paths it leaves alone.',
        evidence: false,
      },
      {
        id: 'landing',
        text: 'Where the change ends: on this machine, pushed, in a pull request or merged.',
        evidence: false,
      },
      {
        id: 'reviews',
        text: 'The reviews of the whole change before it ends, and who reads their findings.',
        evidence: false,
      },
      {
        id: 'texts',
        text:
          'Approval of texts people read, such as product text or a README, and when it is given.',
        evidence: false,
      },
      {
        id: 'names',
        text:
          'Names the person will type or see that the work adds: commands, their words, files they write.',
        evidence: false,
      },
      {
        id: 'money',
        text: 'Steps that spend money, such as paid runs, and how many are approved.',
        evidence: false,
      },
      {
        id: 'irreversible',
        text:
          'Steps that cannot be undone, such as a delete outside git, and the backup each gets.',
        evidence: false,
      },
      {
        id: 'decisions',
        text:
          'Decisions the person keeps: architecture, authentication, data migration, the shape of a public interface, a dependency or technology choice.',
        evidence: false,
      },
      {
        id: 'tradeoffs',
        text: 'What gives way when two aims of the work conflict.',
        evidence: false,
      },
      {
        id: 'measurements',
        text: 'What to do on each outcome of a measurement the work turns on.',
        evidence: false,
      },
      {
        id: 'rigor',
        text:
          'The rigor of the work: its depth, the tests and reviews it needs, what counts as done.',
        evidence: false,
      },
      {
        id: 'return',
        text: 'When the person returns, and what they want to find then.',
        evidence: false,
      },
    ],
  });
});

test('reads a hyphenated id and leaves out a field a kind does not hold', (t) => {
  const path = writeKinds(
    t,
    '[{"id":"paid-runs","text":"Paid runs.","evidence":false,"note":"x"}]',
  );

  assert.deepEqual(readPointKinds(path), {
    kind: 'kinds',
    kinds: [{ id: 'paid-runs', text: 'Paid runs.', evidence: false }],
  });
});

test('fails on a file that is not on disk', (t) => {
  const kinds = readPointKinds(join(makeTempDir(t), 'gone.json'));

  assert.ok(kinds.kind === 'failure');
  assert.match(kinds.detail, /^cannot read .*gone\.json: ENOENT/u);
});

test('fails on a file that is not JSON', (t) => {
  const path = writeKinds(t, '[{"id":');

  assert.deepEqual(readPointKinds(path), {
    kind: 'failure',
    detail: `${ path } is not JSON`,
  });
});

test('fails on a file that is not an array', (t) => {
  const path = writeKinds(t, '{"kinds":[]}');

  assert.deepEqual(readPointKinds(path), {
    kind: 'failure',
    detail: `${ path } ${ SHAPE_FAILURE }`,
  });
});

test('fails on a kind without a text', (t) => {
  const path = writeKinds(t, '[{"id":"out","evidence":false}]');

  assert.deepEqual(readPointKinds(path), {
    kind: 'failure',
    detail: `${ path } ${ SHAPE_FAILURE }`,
  });
});

test('fails on an evidence flag that is not a boolean', (t) => {
  const path = writeKinds(t, '[{"id":"out","text":"T.","evidence":"no"}]');

  assert.deepEqual(readPointKinds(path), {
    kind: 'failure',
    detail: `${ path } ${ SHAPE_FAILURE }`,
  });
});

test('fails on a duplicate id', (t) => {
  const path = writeKinds(t, '[{"id":"out","text":"A.","evidence":false},'
    + '{"id":"finish","text":"B.","evidence":true},{"id":"out","text":"C.","evidence":false}]');

  assert.deepEqual(readPointKinds(path), {
    kind: 'failure',
    detail: `${ path } holds the id out twice`,
  });
});

test('fails on an id with a digit', (t) => {
  const path = writeKinds(t, '[{"id":"out2","text":"T.","evidence":false}]');

  assert.deepEqual(readPointKinds(path), {
    kind: 'failure',
    detail: `${ path } holds the id "out2"`,
  });
});

test('fails on an id with an uppercase letter', (t) => {
  const path = writeKinds(t, '[{"id":"Out","text":"T.","evidence":false}]');

  assert.deepEqual(readPointKinds(path), {
    kind: 'failure',
    detail: `${ path } holds the id "Out"`,
  });
});

test('fails on an id with a trailing hyphen', (t) => {
  const path = writeKinds(t, '[{"id":"out-","text":"T.","evidence":false}]');

  assert.deepEqual(readPointKinds(path), {
    kind: 'failure',
    detail: `${ path } holds the id "out-"`,
  });
});

test('fails on an empty id', (t) => {
  const path = writeKinds(t, '[{"id":"","text":"T.","evidence":false}]');

  assert.deepEqual(readPointKinds(path), {
    kind: 'failure',
    detail: `${ path } holds the id ""`,
  });
});

function writeKinds(t: TestContext, text: string): string {
  const path = join(makeTempDir(t), 'point-kinds.json');

  writeFileSync(path, text);

  return path;
}
