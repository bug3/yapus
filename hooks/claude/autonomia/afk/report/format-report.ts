import type {
  ApiStepRow,
  AskRow,
  BackupRow,
  DecisionRow,
  DirectionRow,
  HoldRow,
  RefuseRow,
  RevisionRow,
  SkipRow,
} from '../state/run-row-kinds.ts';
import { type FinishResults, isAfterCheck } from '../../../../shared/afk/finish-limits.ts';
import { formatCode, formatCodeBlock, toOneLine } from '../../../shared/afk/report/format-code.ts';
import {
  formatAskItems,
  formatHead,
  getAskSource,
  getSkippedSteps,
  getTakenCommits,
  isWithoutPrecedent,
  WITHOUT_PRECEDENT,
} from './format-head.ts';
import type { FenceChange } from './get-fence-changes.ts';
import type { RecordIds, ReportFacts } from './get-report-facts.ts';
import type { ReportRow } from './read-report-rows.ts';

const NONE = 'None.';
// A decision whose row the person's decision record does not hold, as when
// decide could not write it.
const NOT_WRITTEN = 'not written';
const ITEM_INDENT = '  ';
const BLOCK_INDENT = '  ';
// A full ref's prefix, which the restore point's copy of a ref leaves out.
const REFS_PREFIX = 'refs/';

// The report as markdown: the head, its first line the title, then the
// asks the head lists, each by the number of its row, when there is one,
// then the revisions of the finish list, the decisions taken in the person's place,
// each by the number of its row in record.jsonl, which the person answers
// with, those that change a public interface first, then those without
// precedent, the direction rows, the finish items, the held items, the API steps let through
// with their commands, the skipped steps with their ready commands, the
// fences, the commits, the backups and the restore point's refs.
export function formatReport(facts: ReportFacts): string {
  const [outcome = '', ...head] = formatHead(facts);
  const { rows } = facts.rows;

  return [
    `# ${ outcome }`,
    ...head,
    ...(facts.asks.length === 0
      ? []
      : formatSection('Asked items', facts.asks.flatMap(formatAsk))),
    ...formatSection('Finish list revisions', filterKind(rows, 'revision').map(
      (row, index) => formatRevision(row, index),
    )),
    ...formatSection('Decisions taken in your place', formatDecisions(rows, facts.recordIds)),
    ...formatSection('Direction', filterKind(rows, 'direction').map(formatDirection)),
    ...formatSection('Finish items', formatItems(facts)),
    ...formatSection('Held items', formatHolds(facts)),
    ...formatSection(
      'API steps let through',
      filterKind(rows, 'api-step').flatMap(formatApiStep),
    ),
    ...formatSection('Skipped steps', formatSkips(rows)),
    ...formatSection('Fences', [
      ...getUnreadList(facts),
      ...facts.fences.map((change) => formatFence(change)),
    ]),
    ...formatSection(
      'Commits since the handover',
      (getTakenCommits(facts) ?? [...facts.commits, ...facts.rootCommits]).map(
        ({ id, subject }) => `- ${ formatCode(id) } ${ toOneLine(subject) }`,
      ),
    ),
    ...formatSection('Backups', filterKind(rows, 'backup').map(formatBackup)),
    ...formatSection('Restore point', formatRestoreRefs(facts)),
    '',
  ].join('\n');
}

function formatSection(heading: string, lines: readonly string[]): string[] {
  return ['', `## ${ heading }`, '', ...(lines.length === 0 ? [NONE] : lines)];
}

function formatRevision(row: RevisionRow, index: number): string {
  return `- Revision ${ String(index) }, row ${ String(row.n) }: ${ toOneLine(row.reason) }`;
}

// A direction row by its number and time, with its stand, drift, next and,
// when it holds them, spent and previous.
function formatDirection(row: DirectionRow): string {
  const previous = row.previous === undefined ? '' : `; previous: ${ toOneLine(row.previous) }`;

  const spent = row.spent === undefined ? '' : `spent: ${ toOneLine(row.spent) }; `;

  return `- Row ${ String(row.n) }, ${ toOneLine(row.time) }: ${ toOneLine(row.stand) }; `
    + `${ spent }drift: ${ toOneLine(row.drift) }; next: ${ toOneLine(row.next) }${ previous }`;
}

// Those that change a public interface first, then those without precedent,
// the model's own recommendation, then the rest, each group in the record's
// order, after the line that says why the person's decision record was not
// read.
function formatDecisions(rows: readonly ReportRow[], recordIds: RecordIds): string[] {
  const decisions = filterKind(rows, 'decision');
  const others = decisions.filter((row) => !row.publicInterface);
  const ordered = [
    ...decisions.filter((row) => row.publicInterface),
    ...others.filter((row) => isWithoutPrecedent(row)),
    ...others.filter((row) => !isWithoutPrecedent(row)),
  ];
  const unread = recordIds.kind === 'unread' && ordered.length > 0
    ? [`Your decision record was not read: ${ toOneLine(recordIds.cause) }.`, '']
    : [];

  return [
    ...unread,
    ...ordered.flatMap((row) => formatDecision(row, rows, recordIds)),
  ];
}

function formatDecision(
  row: DecisionRow,
  rows: readonly ReportRow[],
  recordIds: RecordIds,
): string[] {
  return [
    `- Decision ${ String(row.n) }, ${ toOneLine(row.subject) }: ${ toOneLine(row.choice) }`,
    ...formatQuestion(row, rows),
    ...(row.publicInterface ? [`${ ITEM_INDENT }- Changes a public interface.`] : []),
    `${ ITEM_INDENT }- Source: ${ formatSource(row) }.`,
    ...formatRecordId(row, recordIds),
    `${ ITEM_INDENT }- Reason: ${ toOneLine(row.reason) }`,
    `${ ITEM_INDENT }- Way back: ${ toOneLine(row.wayBack) }`,
  ];
}

// An ask the report lists, with its items, its question, its source and why.
function formatAsk(ask: AskRow): string[] {
  return [
    `- Row ${ String(ask.n) }, ${ formatAskItems(ask) }: ${ toOneLine(ask.question) }`,
    `${ ITEM_INDENT }- Source: ${ getAskSource(ask) }.`,
    `${ ITEM_INDENT }- Reason: ${ toOneLine(ask.reason) }`,
  ];
}

// The text of the question row the decision answers, when it answers one.
function formatQuestion(row: DecisionRow, rows: readonly ReportRow[]): string[] {
  if (row.question === undefined) {
    return [];
  }

  const label = `${ ITEM_INDENT }- Question, row ${ String(row.question) }`;
  const question = rows.find((candidate) => candidate.n === row.question);

  return question?.kind === 'question'
    ? [`${ label }: ${ toOneLine(question.text) }`]
    : [`${ label }: not a question row of the record.`];
}

// A precedent source with the ids of the past decisions it followed, and the
// model's own recommendation marked as without precedent.
function formatSource(row: DecisionRow): string {
  switch (row.source) {
    case 'precedent':
      return `precedent, ${ row.precedents.map((id) => toOneLine(id)).join(', ') }`;
    case 'recommendation':
      return `recommendation, ${ WITHOUT_PRECEDENT }`;
    case 'agreement':
    case 'plan':
    case 'project':
      return row.source;
  }
}

// The decision's id in the person's decision record; none when the record was
// not read, which the section's first line says.
function formatRecordId(row: DecisionRow, recordIds: RecordIds): string[] {
  if (recordIds.kind === 'unread') {
    return [];
  }

  return [`${ ITEM_INDENT }- Your decision record: ${ recordIds.ids.get(row.n) ?? NOT_WRITTEN }.`];
}

// What the line of the finish check adds when finish.json was revised after
// it, since the texts below are then the revised ones and the outcomes are not.
function getRevisedNote(rows: readonly ReportRow[], results: FinishResults): string {
  const revision = filterKind(rows, 'revision').findLast((row) => isAfterCheck(results, row));

  return revision === undefined ? '' : `, before row ${ String(revision.n) } revised the list`;
}

// The last finish check's outcome of each item, with its exit code and the
// item's text from finish.json.
function formatItems(facts: ReportFacts): string[] {
  const { list, results } = facts.finish;
  const items = list.kind === 'read' ? list.value.items : [];
  const unreadList = getUnreadList(facts);

  switch (results.kind) {
    case 'absent':
      return [
        ...unreadList,
        'No finish check has run.',
        ...items.map(({ id, text }) => `- ${ toOneLine(id) }: ${ toOneLine(text) }`),
      ];
    case 'invalid':
      return [...unreadList, `${ formatCode('finish-results.json') } could not be read.`];
    case 'read':
      return [
        ...unreadList,
        `Finish check of ${ toOneLine(results.value.checkedAt) }${
          getRevisedNote(facts.rows.rows, results.value) }:`,
        '',
        ...results.value.items.map(({ id, outcome, exitCode }) => {
          const code = exitCode === undefined ? '' : `, exit ${ String(exitCode) }`;
          const text = items.find((item) => item.id === id)?.text;
          const label = text === undefined ? '' : `: ${ toOneLine(text) }`;

          return `- ${ toOneLine(id) }, ${ outcome }${ code }${ label }`;
        }),
      ];
  }
}

// A section's first line when finish.json is there but not of its form, so
// its items and fences are not shown.
function getUnreadList(facts: ReportFacts): string[] {
  return facts.finish.list.kind === 'invalid'
    ? [`${ formatCode('finish.json') } could not be read.`]
    : [];
}

// Each item the last finish check holds, as the head counts them, in the
// check's order, with the newest hold row of that item and the guard row it
// points at. An item with no readable hold row has no line. The hold rows of
// every other item stay in record.jsonl.
function formatHolds(facts: ReportFacts): string[] {
  const { results } = facts.finish;
  const { rows } = facts.rows;

  if (results.kind !== 'read') {
    return [];
  }

  const holds = filterKind(rows, 'hold');

  return results.value.items
    .filter(({ outcome }) => outcome === 'held')
    .map(({ id }) => holds.findLast((hold) => hold.item === id))
    .filter((hold) => hold !== undefined)
    .map((hold) => formatHold(hold, rows));
}

// A hold row with the guard row it points at.
function formatHold(hold: HoldRow, rows: readonly ReportRow[]): string {
  const guard = rows.find((row) => row.n === hold.row);
  const isGuard = guard?.kind === 'skip' || guard?.kind === 'refuse';
  const kind = isGuard ? `, ${ formatGuard(guard) }` : '';

  return `- ${ toOneLine(hold.item) }, held on row ${ String(hold.row) }${ kind }.`;
}

// Each step left for the person, with its reason and its command.
function formatSkips(rows: readonly ReportRow[]): string[] {
  return getSkippedSteps(rows)
    .flatMap((row) => [
      `- Row ${ String(row.n) }, ${ formatGuard(row) }: ${ toOneLine(row.reason) }`,
      '',
      ...formatCodeBlock(row.command, BLOCK_INDENT),
    ]);
}

// A command naming an API key that the guard let through as one of the run's
// --api-steps.
function formatApiStep(row: ApiStepRow): string[] {
  return [
    `- Row ${ String(row.n) }:`,
    '',
    ...formatCodeBlock(row.command, BLOCK_INDENT),
  ];
}

function formatGuard(row: SkipRow | RefuseRow): string {
  return row.kind === 'skip' ? row.guard : `${ row.guard } (${ row.cause })`;
}

// What git shows of a fence since the restore point, and the backups the
// guard made under it, which cover the files git ignores.
function formatFence(change: FenceChange): string {
  const text = toOneLine(change.fence.text);

  if (change.kind === 'unchecked') {
    return `- ${ text }: not checked, it names no path.`;
  }

  const globs = change.fence.paths.map((glob) => formatCode(glob)).join(', ');
  const shown = change.changed.length === 0
    ? 'git shows no change.'
    : `git shows a change in ${ formatPaths(change.changed) }.`;
  const backedUp = change.backedUp.length === 0
    ? ''
    : ` Backed up before a delete or an overwrite: ${ formatPaths(change.backedUp) }.`;

  return `- ${ text } (${ globs }): ${ shown }${ backedUp }`;
}

function formatPaths(paths: readonly string[]): string {
  return paths.map((path) => formatCode(path)).join(', ');
}

// The restore point's refs of the index, the working tree and the branch
// checked out at the handover, each that git holds, then the count of the
// other copies, which can run to thousands in a repository with many
// branches and tags.
function formatRestoreRefs(facts: ReportFacts): string[] {
  const { restorePrefix: prefix, restoreRefs: refs, handoverBranch: branch } = facts;
  const named = [
    { label: 'Index', ref: `${ prefix }index` },
    { label: 'Working tree', ref: `${ prefix }working-tree` },
    ...(branch?.startsWith(REFS_PREFIX) === true
      ? [{
        label: 'Branch checked out at the handover',
        ref: `${ prefix }${ branch.slice(REFS_PREFIX.length) }`,
      }]
      : []),
  ].filter(({ ref }) => refs.includes(ref));
  const others = refs.length - named.length;
  const othersLine = `- Other copies: ${ String(others) }, under ${ formatCode(prefix) }.`;

  return [
    ...named.map(({ label, ref }) => `- ${ label }: ${ formatCode(ref) }`),
    ...(others === 0 ? [] : [othersLine]),
  ];
}

function formatBackup(row: BackupRow): string {
  return `- ${ formatCode(row.original) } to ${ formatCode(row.copy) }, `
    + `${ String(row.bytes) } bytes.`;
}

function filterKind<K extends ReportRow['kind']>(
  rows: readonly ReportRow[],
  kind: K,
): Extract<ReportRow, { kind: K }>[] {
  return rows.filter((row): row is Extract<ReportRow, { kind: K }> => row.kind === kind);
}
