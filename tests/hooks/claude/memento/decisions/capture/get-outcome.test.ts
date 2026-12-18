import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  getOutcome,
  type Input,
} from '../../../../../../hooks/claude/memento/decisions/capture/get-outcome.ts';
import {
  readSorting,
} from '../../../../../../hooks/claude/memento/memory/sorting/read-sorting.ts';
import type {
  BoxRow,
} from '../../../../../../hooks/shared/decisions/decision-row-kinds.ts';
import {
  readDecisionRows,
} from '../../../../../../hooks/shared/decisions/read-decision-rows.ts';
import { isRecord } from '../../../../../../hooks/shared/is-record.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeDecisionRecord } from '../../../shared/decisions/helpers/make-decision-record.ts';
import {
  CHAT_RESULT,
  COLOR,
  makeBoxInput,
  makeToolInput,
  MULTI_SELECT,
  OTHER,
  OWN_TEXT,
  QUESTIONS,
  RECOMMENDED,
  REFUSED_RESULT,
  SESSION_ID,
  SIZES,
} from './make-box-input.ts';

const TIME = '2026-12-01T09:22:22.000Z';
const DATA_DIR = '/home/person/.claude/.yapus/state/yapus';
const RUN_SH = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks', 'run.sh');
const ASK_TAIL = '`lesson <id> --home nothing|check|repository|work|project|person --reason <why> '
  + '[--path <file>]`: the homes of steps 1 to 5 in that order, work for a repository lesson '
  + 'kept as a work item, --path for every home but nothing.';
const UNANSWERED = { questions: QUESTIONS, annotations: {} };

interface Place {
  readonly projectRoot: string;
  readonly recordDirectory: string;
}

test('writes a pick of the recommended option as one row per question, silently', (t) => {
  const place = makePlace(t);

  assert.deepEqual(getOutcome(makeInput(place, makeBoxInput(RECOMMENDED))), { kind: 'silence' });
  assert.deepEqual(readDecisionRows(place.recordDirectory), {
    rows: [
      {
        id: '2026-12:1',
        n: 1,
        time: TIME,
        project: place.projectRoot,
        session: SESSION_ID,
        kind: 'box',
        question: COLOR,
        header: 'Color',
        options: QUESTIONS[0].options,
        multiSelect: false,
        recommended: ['Red (Recommended)'],
        answer: 'Red (Recommended)',
        form: 'took-recommended',
      },
      {
        id: '2026-12:2',
        n: 2,
        time: TIME,
        project: place.projectRoot,
        session: SESSION_ID,
        kind: 'box',
        question: SIZES,
        header: 'Sizes',
        options: QUESTIONS[1].options,
        multiSelect: true,
        recommended: [],
        answer: ['Small'],
        form: 'no-recommendation',
      },
    ],
    unreadable: 0,
  });
});

test('writes a multi-select answer by its labels, silently', (t) => {
  const place = makePlace(t);

  assert.deepEqual(getOutcome(makeInput(place, makeBoxInput(MULTI_SELECT))), { kind: 'silence' });
  assert.deepEqual(readForms(place), [
    ['Red (Recommended)', 'took-recommended'],
    [['Small', 'Large'], 'no-recommendation'],
  ]);
});

test('writes a pick of another option and asks for its lesson with the command and the '
  + 'sorting text', (t) => {
  const place = makePlace(t);
  const outcome = getOutcome(makeInput(place, makeBoxInput(OTHER)));

  assert.deepEqual(readForms(place), [['Blue', 'other-option'], [['Small'], 'no-recommendation']]);
  assert.equal(readContext(outcome), [
    `The person's answer to "${ COLOR }" left your recommendation; it is row 2026-12:1 of the `
      + 'person\'s decision record.',
    'Find the lesson of each such row by the steps below, put it in its one place, and record '
      + `where with \`bash ${ RUN_SH } claude/memento/decisions/record ${
        place.recordDirectory } ${ DATA_DIR } ${ SESSION_ID } ${ place.projectRoot }\` ${
        ASK_TAIL }`,
    readSortingText(place),
  ].join('\n'));
});

test('writes own text while a recommendation was shown and asks for its lesson', (t) => {
  const place = makePlace(t);
  const outcome = getOutcome(makeInput(place, makeBoxInput(OWN_TEXT)));

  assert.deepEqual(readForms(place), [['Purple', 'own-text'], [['Small'], 'no-recommendation']]);
  assert.ok(readContext(outcome).startsWith(
    `The person's answer to "${ COLOR }" left your recommendation; it is row 2026-12:1 of the `
      + 'person\'s decision record.\nFind the lesson of each such row ',
  ));
});

test('writes a pick of another option and asks for nothing without a data directory', (t) => {
  const place = makePlace(t);
  const outcome = getOutcome({ ...makeInput(place, makeBoxInput(OTHER)), dataDir: undefined });

  assert.deepEqual(outcome, { kind: 'silence' });
  assert.deepEqual(readForms(place), [['Blue', 'other-option'], [['Small'], 'no-recommendation']]);
});

test('writes a pick of another option and asks for nothing when the data directory holds a '
  + 'line break', (t) => {
  const place = makePlace(t);
  const outcome = getOutcome({ ...makeInput(place, makeBoxInput(OTHER)), dataDir: '/d\ne' });

  assert.deepEqual(outcome, { kind: 'silence' });
  assert.deepEqual(readForms(place), [['Blue', 'other-option'], [['Small'], 'no-recommendation']]);
});

test('writes own text with no recommendation shown, silently', (t) => {
  const place = makePlace(t);
  const outcome = getOutcome(makeInput(place, makeBoxInput({ [SIZES]: 'Tiny' })));

  assert.deepEqual(outcome, { kind: 'silence' });
  assert.deepEqual(readForms(place), [['Tiny', 'own-text']]);
});

test('numbers its rows after those the record holds', (t) => {
  const projectRoot = makeTempDir(t);
  const record = makeDecisionRecord(t, [{
    time: TIME,
    row: {
      kind: 'confirmation',
      project: projectRoot,
      session: 's0',
      confirms: '2026-11:1',
      quote: 'ok',
      quoteTime: TIME,
    },
  }]);
  const place = { projectRoot, recordDirectory: record.directory };

  getOutcome(makeInput(place, makeBoxInput(OTHER)));

  assert.deepEqual(readDecisionRows(place.recordDirectory).rows.map(({ id }) => id), [
    '2026-12:1',
    '2026-12:2',
    '2026-12:3',
  ]);
});

test('writes nothing for "Chat about this"', (t) => {
  const place = makePlace(t);

  assert.deepEqual(getOutcome(makeInput(place, makeToolInput(UNANSWERED, CHAT_RESULT))), {
    kind: 'silence',
  });
  assert.equal(existsSync(place.recordDirectory), false);
});

test('writes nothing for a refused box', (t) => {
  const place = makePlace(t);

  assert.deepEqual(getOutcome(makeInput(place, makeToolInput(UNANSWERED, REFUSED_RESULT))), {
    kind: 'silence',
  });
  assert.equal(existsSync(place.recordDirectory), false);
});

test('writes nothing for a call with no answer', (t) => {
  const place = makePlace(t);

  assert.deepEqual(getOutcome(makeInput(place, makeBoxInput({}))), { kind: 'silence' });
  assert.equal(existsSync(place.recordDirectory), false);
});

test('fails and writes nothing for stdin it cannot read', (t) => {
  const place = makePlace(t);

  assert.deepEqual(getOutcome(makeInput(place, '{')), {
    kind: 'failure',
    detail: 'stdin is not JSON; the box answer is not written to the decision record',
  });
  assert.equal(existsSync(place.recordDirectory), false);
});

test('fails and writes nothing for a box with a question it cannot read', (t) => {
  const place = makePlace(t);
  const stdinText = makeBoxInput(RECOMMENDED, {}, [QUESTIONS[0], { question: SIZES }]);
  const outcome = getOutcome(makeInput(place, stdinText));

  assert.equal(outcome.kind, 'failure');
  assert.equal(existsSync(place.recordDirectory), false);
});

test('fails and writes nothing without an absolute project root', (t) => {
  const place = makePlace(t);
  const input = { ...makeInput(place, makeBoxInput(RECOMMENDED)), projectRoot: 'project' };

  assert.deepEqual(getOutcome(input), {
    kind: 'failure',
    detail: 'CLAUDE_PROJECT_DIR is not an absolute path; the box answer is not written to the '
      + 'decision record',
  });
  assert.equal(existsSync(place.recordDirectory), false);
});

test('fails without a record directory', (t) => {
  const input = {
    ...makeInput(makePlace(t), makeBoxInput(RECOMMENDED)),
    recordDirectory: undefined,
  };

  assert.deepEqual(getOutcome(input), {
    kind: 'failure',
    detail: 'the configuration directory, CLAUDE_CONFIG_DIR or else .claude under HOME, is not '
      + 'set or not an absolute path; the box answer is not written to the decision record',
  });
});

test('fails when the record cannot be written', (t) => {
  const place = makePlace(t);

  mkdirSync(dirname(place.recordDirectory), { recursive: true });
  writeFileSync(place.recordDirectory, 'a file');

  const outcome = getOutcome(makeInput(place, makeBoxInput(OTHER)));

  assert.ok(outcome.kind === 'failure');
  assert.match(
    outcome.detail,
    /^cannot write the decision record: .+; the box answer is not written to the decision record$/u,
  );
});

function makePlace(t: TestContext): Place {
  return {
    projectRoot: makeTempDir(t),
    recordDirectory: join(makeTempDir(t), '.yapus', 'decisions'),
  };
}

function makeInput(place: Place, stdinText: string): Input {
  return { ...place, stdinText, dataDir: DATA_DIR, time: TIME };
}

// The sorting text with the project's memory and the person's rules beside
// the record directory in its placeholders.
function readSortingText(place: Place): string {
  const sorting = readSorting({
    memory: join(place.projectRoot, '.yapus', 'memory'),
    personRules: join(dirname(place.recordDirectory), 'memory', 'rules'),
  });

  assert.ok(sorting.kind === 'text');

  return sorting.text;
}

// Each box row's answer and form, in row order.
function readForms(place: Place): readonly (readonly unknown[])[] {
  return readDecisionRows(place.recordDirectory).rows
    .filter((row): row is BoxRow => row.kind === 'box')
    .map((row) => [row.answer, row.form]);
}

function readContext(outcome: ReturnType<typeof getOutcome>): string {
  assert.ok(outcome.kind === 'output');

  const output: unknown = JSON.parse(outcome.json);

  assert.ok(isRecord(output) && isRecord(output.hookSpecificOutput));
  assert.equal(output.hookSpecificOutput.hookEventName, 'PostToolUse');

  const { additionalContext } = output.hookSpecificOutput;

  assert.ok(typeof additionalContext === 'string');

  return additionalContext;
}
