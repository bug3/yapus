import { readRecord } from '../../../../../shared/files/read-record.ts';
import { formatMessage } from '../../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../../shared/get-first-line.ts';
import { getTarget } from '../../../../../shared/settings/get-target.ts';
import { readRunState } from '../../../../shared/afk/state/read-run-state.ts';
import { judgeIds } from '../../record/judge/judge-ids.ts';
import { prepareReview } from './prepare-review.ts';
import { writeVerdicts } from './write-verdicts.ts';

const PROGRAM = 'autonomia afk verdict codex';

function main(): void {
  try {
    const [dataDir, session] = process.argv.slice(2);
    const target = getTarget(dataDir, session);
    const { runId, verdicts, prepare } = readRecord(0);

    const run = target === undefined ? undefined : readRunState(target.dataDir, target.sessionId);

    if (run?.kind === 'run' && run.state.endedAt === undefined && run.state.runId === runId) {
      if (typeof prepare === 'string' && judgeIds.item.test(prepare)) {
        process.stdout.write(JSON.stringify(prepareReview(run.state, prepare)));

        return;
      }

      if (Array.isArray(verdicts)) {
        writeVerdicts(run.state, verdicts);

        return;
      }
    }

    process.stderr.write(`${ formatMessage(PROGRAM, 'Check the session and verdicts') }\n`);
  } catch (error) {
    process.stderr.write(`${ formatMessage(PROGRAM, getFirstLine(error)) }\n`);
  }

  process.exitCode = 2;
}

main();
