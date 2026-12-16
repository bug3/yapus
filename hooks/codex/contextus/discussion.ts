import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { readDecisionRows } from '../../shared/decisions/read-decision-rows.ts';
import { checkAgreement } from '../../shared/discussion/check-agreement.ts';
import { getAgreementPath } from '../../shared/discussion/get-agreement-path.ts';
import { parseAgreement } from '../../shared/discussion/parse-agreement.ts';
import { readPointKinds } from '../../shared/discussion/read-point-kinds.ts';
import { type Fields, readRecord } from '../../shared/files/read-record.ts';
import { writeRecord } from '../../shared/files/write-record.ts';
import { logs } from '../../shared/handoff/session-log.ts';
import { machineRoot } from '../../shared/history/machine-root.ts';
import { isMonthName } from '../../shared/sessions/is-month-name.ts';
import { isTopicName } from '../../shared/sessions/is-topic-name.ts';
import { logId, witnessed } from '../memento/capture.ts';
import { runtimePath } from '../session/read-hook.ts';

export function validPlan(plan: string): boolean {
  const [month = '', topic = '', ...extra] = plan.split('/');

  return extra.length === 0 && isMonthName(month) && isTopicName(topic);
}

export function discussion(
  source: { home: string; project: string; session: string },
  plan: string,
  isAfk: boolean,
): Fields {
  if (isAfk || !validPlan(plan)) {
    throw new Error('Use an interactive session and a YYYY-MM/topic plan');
  }

  const { home, project, session } = source;
  const kinds = readPointKinds();

  if (kinds.kind === 'failure') {
    throw new Error(kinds.detail);
  }

  const path = getAgreementPath(project, plan);
  const isPresent = existsSync(path);

  if (isPresent && realpathSync(path) !== path) {
    throw new Error('The agreement must be inside this project');
  }

  const parsed = parseAgreement(isPresent ? readFileSync(path, 'utf8') : '');
  const unanswered = kinds.kinds.filter((kind) =>
    !parsed.points.some((point) => point.kind === kind.id));
  const { rows, unreadable } = readDecisionRows(join(machineRoot(home), 'decisions'));
  const record = rows.filter((row) => row.project === project);
  const checked = checkAgreement(parsed, kinds.kinds, { kind: 'rows', rows: record });
  const row = record.find((entry) => entry.id === parsed.ok?.row);
  const expected = `approve ${ parsed.okChoice }`;
  const preview = join(runtimePath(home, session), 'contextus', 'agreement.json');

  if (checked.kind === 'agreed' && checked.ok.kind === 'checked' && unreadable === 0
    && row?.kind === 'agreement') {
    const evidence = logs(project).find((log) => (log.client === 'codex'
      ? logId(log.session) : log.session) === row.session);
    const line = evidence?.records.find((entry) => entry.time === row.quoteTime
      && typeof entry.prompt === 'string' && entry.prompt.includes(row.quote));
    const time = Date.parse(row.quoteTime);

    if (evidence?.client === 'codex') {
      const runtime = runtimePath(home, evidence.session);
      const shown = join(runtime, 'contextus/agreement.json');
      const proof = existsSync(shown) ? readRecord(shown) : undefined;

      if (proof?.choice === parsed.okChoice && proof.path === path && Number(proof.time) < time
        && line?.prompt === expected && row.quote === expected
        && witnessed(runtime, row.quoteTime, expected)) {
        return { status: 'agreed', path, choice: parsed.okChoice, row: row.id };
      }
    } else if (line !== undefined && row.quote.trim() !== '' && row.origin !== 'codex') {
      return { status: 'agreed', path, choice: parsed.okChoice, row: row.id };
    }
  }

  if (isPresent && parsed.problems.length === 0 && unanswered.length === 0
    && parsed.ok === undefined && checked.kind === 'problems' && checked.problems.length === 1) {
    writeRecord(preview, { choice: parsed.okChoice, time: Date.now(), path });

    return { status: 'awaiting-person', path, choice: parsed.okChoice, expected };
  }

  return {
    status: 'incomplete', path, questions: unanswered.slice(0, 5),
    problems: checked.kind === 'problems' ? checked.problems : ['Missing verified human evidence'],
  };
}
