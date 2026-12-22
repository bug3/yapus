import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { parseCall } from './parse-call.ts';
import { run } from './run.ts';

const PROGRAM = 'orchestra codex run';

async function main(): Promise<void> {
  const call = parseCall(process.argv.slice(2));

  if (call === undefined) {
    fail(`usage: ${ PROGRAM } <state dir> <session id> <agent id> <project root> `
      + '<transcript> <cwd>');

    return;
  }

  process.stdout.write(`${ await run(call, process.env) }\n`);
}

function fail(detail: string): void {
  process.stderr.write(`${ formatMessage(PROGRAM, detail) }\n`);
  process.exitCode = 2;
}

try {
  await main();
} catch (error) {
  fail(`crashed: ${ getFirstLine(error) }; tell the person`);
}
