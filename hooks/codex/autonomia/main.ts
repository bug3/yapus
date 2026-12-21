import { readRecord } from '../../shared/files/read-record.ts';
import { getFirstLine } from '../../shared/get-first-line.ts';
import { readHook } from '../session/read-hook.ts';
import { handleEvent } from '../session/run-hook.ts';
import { answerHook } from './afk/answer-hook.ts';
import { toCodexWords } from './afk/to-codex-words.ts';

// Codex takes a Stop hook that fails as a continuation and sends the session
// back with no cap, so a Stop ends in exit 0 with no output on every failure.
// Input that does not parse names no event and fails, so a tool call it hid is
// blocked during a run; the package gives the Stop command its exit 0 then.
// Every other event fails as runHook does, the line a Claude Code program gave
// reading /afk as $autonomia:afk.
async function main(): Promise<void> {
  let isStop = false;

  try {
    const input = readRecord(0);

    isStop = input.hook_event_name === 'Stop';

    const output = await handleEvent(readHook(input, process.env), answerHook);

    if (output !== undefined) {
      process.stdout.write(`${ JSON.stringify(output) }\n`);
    }
  } catch (error) {
    if (!isStop) {
      process.stderr.write('Yapus hook failed. Check the installation. '
        + `${ toCodexWords(getFirstLine(error)) }\n`);
      process.exitCode = 2;
    }
  }
}

await main();
