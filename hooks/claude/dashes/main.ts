import { writeSync } from 'node:fs';
import { getFirstLine } from '../../shared/get-first-line.ts';
import { getMessagesWithinLimit } from './get-messages-within-limit.ts';
import { isExcluded } from './is-excluded.ts';
import { formatMessage } from './output/format-message.ts';
import { getExitCode } from './output/get-exit-code.ts';

const LIMIT_SECONDS = 5;

// In a project on the ordo exclusion list a call whose input ends within the
// limit passes unjudged; one whose input does not is blocked, as anywhere.
async function main(): Promise<void> {
  try {
    const projectDir = process.env.CLAUDE_PROJECT_DIR ?? '';
    const home = process.env.HOME ?? '';
    const { env } = process;
    const isProjectExcluded = () => isExcluded(projectDir, home, env);

    stop(await getMessagesWithinLimit({
      stdin: process.stdin,
      limitSeconds: LIMIT_SECONDS,
      isExcluded: isProjectExcluded,
      projectRoot: projectDir,
    }));
  } catch (error) {
    stop([formatMessage(`crashed: ${
      getFirstLine(error) }; the call is blocked, tell the person`)]);
  }
}

// writeSync, because process.exit can drop a pending write to a pipe.
function stop(messages: readonly string[]): never {
  for (const message of messages) {
    writeSync(process.stderr.fd, `${ message }\n`);
  }

  process.exit(getExitCode(messages));
}

await main();
