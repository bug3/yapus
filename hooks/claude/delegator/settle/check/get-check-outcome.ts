import { readFileSync } from 'node:fs';
import { getCodePointName } from '../../../../shared/get-code-point-name.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { readDecisionRows } from '../../decisions/store/read-decision-rows.ts';
import { readPointKinds } from '../read-point-kinds.ts';
import { type AgreementCheck, checkAgreement, type OkRecord } from './check-agreement.ts';
import { findAgreement } from './find-agreement.ts';
import { type AgreementProblem, parseAgreement } from './parse-agreement.ts';

const MISSING = 'ENOENT';
const NO_RECORD = 'this session has no decision record directory';
const NOT_WRITTEN = 'no agreement here yet; write it in the form the procedure gives and run '
  + 'the check again';

// What the check asks: the project, the person's decision record directory,
// undefined when the session has none, the topic, a checked topic name, and
// the time whose UTC month a new topic goes under.
export interface CheckRequest {
  readonly projectRoot: string;
  readonly recordDirectory: string | undefined;
  readonly topic: string;
  readonly time: string;
}

// The check's answer: the pass line for stdout; the lines of the problems,
// each naming the agreement's path and its line when it has one, for
// stderr; or a failure of the check itself. Each line is one line: a control
// character or a line or paragraph separator, such as one in a recorded
// choice or in the project's path, is written as its code point.
export type CheckOutcome =
  | { readonly kind: 'settled'; readonly line: string }
  | { readonly kind: 'problems'; readonly lines: readonly string[] }
  | { readonly kind: 'failure'; readonly detail: string };

type ReadAgreement =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'missing' }
  | { readonly kind: 'failure'; readonly detail: string };

// Checks the topic's agreement.md against the point kinds and the person's
// ok in the decision record. A missing agreement is a problem that names
// the path to write it at. A record that is not given or cannot be read
// leaves the ok not checked, with the cause in the pass line. Reads the
// point kinds, the plans directory, the agreement and the record; writes
// nothing.
export function getCheckOutcome(request: CheckRequest): CheckOutcome {
  const kinds = readPointKinds();

  if (kinds.kind === 'failure') {
    return { kind: 'failure', detail: `${ kinds.detail }; reinstall the plugin` };
  }

  const found = findAgreement(request.projectRoot, request.topic, request.time);

  if (found.kind === 'failure') {
    return found;
  }

  const read = readAgreement(found.path);

  switch (read.kind) {
    case 'failure':
      return read;
    case 'missing':
      return { kind: 'problems', lines: [toPrintableLine(`${ found.path }: ${ NOT_WRITTEN }`)] };
    case 'text':
      break;
  }

  const check = checkAgreement(
    parseAgreement(read.text),
    kinds.kinds,
    readOkRecord(request.recordDirectory),
  );

  return formatCheck(found.path, check);
}

function readAgreement(path: string): ReadAgreement {
  try {
    return { kind: 'text', text: readFileSync(path, 'utf8') };
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === MISSING) {
      return { kind: 'missing' };
    }

    return {
      kind: 'failure',
      detail: `cannot read ${ path }: ${ getFirstLine(error) }; make it a readable file`,
    };
  }
}

function readOkRecord(recordDirectory: string | undefined): OkRecord {
  if (recordDirectory === undefined) {
    return { kind: 'unreached', cause: NO_RECORD };
  }

  try {
    return { kind: 'rows', rows: readDecisionRows(recordDirectory).rows };
  } catch (error) {
    return {
      kind: 'unreached',
      cause: `cannot read the decision record ${ recordDirectory }: ${ getFirstLine(error) }`,
    };
  }
}

function formatCheck(path: string, check: AgreementCheck): CheckOutcome {
  if (check.kind === 'problems') {
    const lines = check.problems.map((problem) => toPrintableLine(formatProblem(path, problem)));

    return { kind: 'problems', lines };
  }

  const ok = check.ok.kind === 'checked'
    ? `ok row ${ check.ok.row }`
    : `ok not checked: ${ check.ok.cause }`;

  const points = `${ String(check.points) } points`;

  return { kind: 'settled', line: toPrintableLine(`settled: ${ path }: ${ points }, ${ ok }`) };
}

function formatProblem(path: string, problem: AgreementProblem): string {
  return problem.line === undefined
    ? `${ path }: ${ problem.detail }`
    : `${ path }:${ String(problem.line) }: ${ problem.detail }`;
}

// The rule of shared/format-message.ts, which keeps it to itself: the check's
// lines carry no program prefix.
function toPrintableLine(line: string): string {
  return Array.from(line, (character) => {
    const codePoint = character.codePointAt(0) ?? 0;

    return isControlOrSeparator(codePoint) ? `<${ getCodePointName(codePoint) }>` : character;
  }).join('');
}

function isControlOrSeparator(codePoint: number): boolean {
  const isControl = codePoint < 0x20 || (codePoint >= 0x7f && codePoint <= 0x9f);

  return isControl || codePoint === 0x2028 || codePoint === 0x2029;
}
