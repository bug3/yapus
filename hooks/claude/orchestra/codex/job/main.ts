import { isAbsolute } from 'node:path';
import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { loadJob } from '../record/finish-job.ts';
import { runJob } from './run-job.ts';

async function main(): Promise<void> {
  const [directory = '', dataDir = '', ...extra] = process.argv.slice(2);

  if (!isAbsolute(directory) || !isAbsolute(dataDir) || extra.length !== 0) {
    fail('usage: orchestra codex job <directory> <state dir>');

    return;
  }

  await runJob(loadJob(directory, dataDir), process.env);
}

function fail(detail: string): void {
  process.stderr.write(`${ formatMessage('orchestra codex job', detail) }\n`);
  process.exitCode = 2;
}

try {
  await main();
} catch (error) {
  fail(`crashed: ${ getFirstLine(error) }; tell the person`);
}
