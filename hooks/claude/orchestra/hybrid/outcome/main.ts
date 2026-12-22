import { isAbsolute } from 'node:path';
import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { isSafeId } from '../../../../shared/is-safe-id.ts';
import { OUTCOMES } from '../../record-agent-row.ts';
import { recordOutcome } from './record-outcome.ts';

const PROGRAM = 'orchestra hybrid outcome';

function main(): void {
  const [dataDir, sessionId, agentId, word, ...extra] = process.argv.slice(2);
  const outcome = OUTCOMES.find((choice) => choice === word);

  if (dataDir === undefined || !isAbsolute(dataDir) || !isSafeId(sessionId)
    || !isSafeId(agentId) || outcome === undefined || extra.length > 0) {
    fail(`usage: ${ PROGRAM } <state dir> <session id> <job> ${ OUTCOMES.join('|') }`);

    return;
  }

  if (!recordOutcome({ dataDir, sessionId }, agentId, outcome)) {
    fail(`no Codex job ${ agentId } has ended in the agent record`);
  }
}

function fail(detail: string): void {
  process.stderr.write(`${ formatMessage(PROGRAM, detail) }\n`);
  process.exitCode = 2;
}

try {
  main();
} catch (error) {
  fail(`cannot record the outcome: ${ getFirstLine(error) }; check the agent record`);
}
