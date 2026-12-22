import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { checkAgreement } from '../../shared/discussion/check-agreement.ts';
import { getAgreementPath } from '../../shared/discussion/get-agreement-path.ts';
import { parseAgreement } from '../../shared/discussion/parse-agreement.ts';
import { readPointKinds } from '../../shared/discussion/read-point-kinds.ts';
import { hashText } from '../../shared/files/hash-text.ts';
import { type Fields, readRecord } from '../../shared/files/read-record.ts';
import { writeRecord } from '../../shared/files/write-record.ts';
import { logs } from '../../shared/handoff/session-log.ts';
import { codexRuntime, decisionsDirectory } from '../../shared/store/layout/machine-store.ts';
import { readDecisionRecord } from '../memento/record-choice.ts';
import { validPlan } from './valid-plan.ts';
import { logId, witnessed } from '../session/prompt-proof.ts';

export function discussion(
  source: {
    home: string; env: NodeJS.ProcessEnv; project: string; session: string; readOnly?: boolean;
  },
  plan: string,
  isAfk: boolean,
): Fields {
  if (isAfk) {
    throw new Error('The discussion needs the person to answer, and an afk run is active in this '
      + 'repository or in another Codex session: it waits until that run ends or the person types '
      + '$autonomia:afk off in the session that holds it');
  }

  if (!validPlan(plan)) {
    throw new Error(`"${ plan }" is not a plan of the form YYYY-MM/topic, the topic in at most `
      + '64 lowercase letters, digits and single hyphens between them');
  }

  const { home, env, project, session } = source;
  const kinds = readPointKinds();

  if (kinds.kind === 'failure') {
    throw new Error(kinds.detail);
  }

  const path = getAgreementPath(project, plan);
  const isPresent = existsSync(path);

  if (isPresent && realpathSync(path) !== path) {
    throw new Error(`${ path } leads through a link: the agreement must be a file of this `
      + 'project');
  }

  const parsed = parseAgreement(isPresent ? readFileSync(path, 'utf8') : '');
  const unanswered = kinds.kinds.filter((kind) =>
    !parsed.points.some((point) => point.kind === kind.id));
  const { rows, unreadable } = readDecisionRecord(decisionsDirectory(home));
  const record = rows.filter((row) => row.project === project);
  const checked = checkAgreement(parsed, kinds.kinds, { kind: 'rows', rows: record });
  const row = record.find((entry) => entry.id === parsed.ok?.row);
  const expected = `approve ${ parsed.okChoice }`;
  const proofPath = (root: string) => join(root, 'contextus/agreements',
    hashText(JSON.stringify([path, parsed.okChoice])));

  if (checked.kind === 'agreed' && checked.ok.kind === 'checked' && unreadable.length === 0
    && row?.kind === 'agreement') {
    const evidence = logs(project).find((log) =>
      (log.client === 'codex') === (row.origin === 'codex')
      && (log.client === 'codex' ? logId(log.session) : log.session) === row.session);
    const line = evidence?.records.find((entry) => entry.time === row.quoteTime
      && typeof entry.prompt === 'string' && entry.prompt.includes(row.quote));
    // Claude Code's agree also takes the ok picked in a question box: the row
    // then quotes the box row's answer and keeps its time, and no typed line
    // holds it.
    const box = record.find((entry) => entry.kind === 'box' && entry.origin !== 'codex'
      && entry.session === row.session && entry.time === row.quoteTime
      && entry.answer === row.quote);
    const time = Date.parse(row.quoteTime);

    if (evidence?.client === 'codex') {
      const runtime = codexRuntime(env, evidence.session);
      const shown = proofPath(runtime);
      const proof = existsSync(shown) ? readRecord(shown) : undefined;

      if (proof?.choice === parsed.okChoice && proof.path === path && Number(proof.time) < time
        && line?.prompt === expected && row.quote === expected
        && witnessed(runtime, row.quoteTime, expected)) {
        return { status: 'agreed', path, choice: parsed.okChoice, row: row.id };
      }
    } else if ((line ?? box) !== undefined && row.quote.trim() !== '' && row.origin !== 'codex') {
      return { status: 'agreed', path, choice: parsed.okChoice, row: row.id };
    }
  }

  if (isPresent && parsed.problems.length === 0 && unanswered.length === 0
    && parsed.ok === undefined && checked.kind === 'problems' && checked.problems.length === 1
    && unreadable.length === 0) {
    const shown = proofPath(codexRuntime(env, session));
    const first = existsSync(shown) ? readRecord(shown) : undefined;
    // A check between the answer and the Ok line must not move the display
    // time past the answer, so the earliest proof of this text stays.
    const isShown = first?.choice === parsed.okChoice && first.path === path
      && typeof first.time === 'number';

    if (source.readOnly !== true && !isShown) {
      writeRecord(shown, { choice: parsed.okChoice, time: Date.now(), path });
    }

    return { status: 'awaiting-person', path, choice: parsed.okChoice, expected };
  }

  const unread = unreadable.map((line) => `Check the unreadable decision row at ${ line }`);
  const unverified = `The ok row ${ parsed.ok?.row ?? '' } is not verified: the check finds no `
    + 'answer of the person behind it in the records it can read or, for a Codex session, not the '
    + `whole line "${ expected }" typed there after this check had shown the text in that `
    + 'session, or the row quotes only a part of it. Take the row out from under ## Ok, run this '
    + 'check again, show the text and have the person type that line in this session, then record '
    + 'it with the whole line as --quote';
  const problems = checked.kind === 'problems' ? [...unread, ...checked.problems] : unread;

  return {
    status: 'incomplete', path, questions: unanswered.slice(0, 5),
    problems: problems.length > 0 ? problems : [unverified],
  };
}
