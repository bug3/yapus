import { writeSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { getWithinLimit } from '../../../../shared/get-within-limit.ts';
import { getConfigDirectory } from '../../../../shared/state/get-config-directory.ts';
import {
  type InvalidState,
  resolveStateDirectory,
} from '../../../../shared/state/resolve-state-directory.ts';
import {
  type Call,
  findPersonRules,
  getHandoverText,
} from '../../memory/handover/get-handover.ts';
import { getStandards } from './standards/get-standards.ts';
import { getVerdict, type Input, type Verdict } from './get-verdict.ts';
import { type Parsed, parseLaunch } from '../../../shared/gates/launch/parse-launch.ts';
import { isSessionOff } from '../../../shared/policy/is-session-off.ts';

const PROGRAM = 'orchestra launch';
const LIMIT_SECONDS = 5;
// Written as a number: to read process.stdout.fd opens the stream, whose pipe
// then takes only the first 64 KB of one write, and a prompt can pass that.
const STDOUT = 1;

type LaunchInput = Input & Call & { readonly configDir: string | undefined };

async function main(): Promise<void> {
  try {
    const input = await getWithinLimit(readInput(), LIMIT_SECONDS);

    if (input === undefined) {
      stop({ kind: 'deny', detail: `no input within ${ String(LIMIT_SECONDS) } seconds; retry` });
    }

    if ('kind' in input) {
      stop({ kind: 'deny', detail: input.detail });
    }

    const verdict = getVerdict(input);

    if (verdict.kind === 'allow') {
      handOver(input);
    }

    stop(verdict);
  } catch (error) {
    stop({ kind: 'deny', detail: `crashed: ${ getFirstLine(error) }; tell the person` });
  }
}

async function readInput(): Promise<LaunchInput | InvalidState> {
  const stdinText = await text(process.stdin);
  const state = resolveStateDirectory(process.env.CLAUDE_PLUGIN_DATA, process.env);

  if (state.kind === 'invalid') {
    return state;
  }

  return {
    stdinText,
    dataDir: state.kind === 'resolved' ? state.path : undefined,
    projectDir: process.env.CLAUDE_PROJECT_DIR,
    personRules: findPersonRules(process.env),
    configDir: getConfigDirectory(process.env),
    time: new Date().toISOString(),
  };
}

// Writes one object for an allowed launch: the rules of the project's and the
// person's memory that name its agent type, and its input with the standards
// of the files its task names. It holds no permission decision, so a question
// the person would get stays. An error in either reading leaves the other as it
// is, and an error in the write leaves the verdict, so the hand-over adds no way
// to block a launch.
function handOver(input: LaunchInput): void {
  const parsed = parseLaunch(input.stdinText);

  if (parsed.kind === 'failure') {
    return;
  }

  const additionalContext = getUnlessError(() => getHandoverText(input, (event) => (
    event.kind === 'launch' && event.agentType === parsed.launch.subagentType
  )));
  const updatedInput = getUnlessError(() => getUpdatedInput(input, parsed));

  if (additionalContext === undefined && updatedInput === undefined) {
    return;
  }

  const output = {
    hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext, updatedInput },
  };

  getUnlessError(() => writeSync(STDOUT, `${ JSON.stringify(output) }\n`));
}

// The whole input of the launch with the standards at the end of its prompt, or
// undefined when none are given: no project, a session switched off, or as
// getStandards says.
function getUpdatedInput(
  { stdinText, dataDir, projectDir, configDir }: LaunchInput,
  { launch, toolInput }: Extract<Parsed, { kind: 'launch' }>,
): Readonly<Record<string, unknown>> | undefined {
  const { prompt } = toolInput;

  if (
    projectDir === undefined || projectDir === '' || typeof prompt !== 'string'
    || isSessionOff(stdinText, dataDir)
  ) {
    return undefined;
  }

  const { subagentType: agentType, description } = launch;
  const standards = getStandards(
    { agentType, description, prompt, projectDir },
    { configDir, projectDir },
  );

  return standards === undefined
    ? undefined
    : { ...toolInput, prompt: `${ prompt }\n\n${ standards }` };
}

function getUnlessError<Given>(get: () => Given): Given | undefined {
  try {
    return get();
  } catch {
    return undefined;
  }
}

function stop(verdict: Verdict): never {
  process.exit(write(verdict));
}

// Exit 2 blocks the Agent call and shows the agent the reason on stderr.
// writeSync, because process.exit can drop a pending write to a pipe.
function write(verdict: Verdict): 0 | 2 {
  switch (verdict.kind) {
    case 'allow':
      return 0;
    case 'deny':
      writeSync(process.stderr.fd, `${ formatMessage(PROGRAM, verdict.detail) }\n`);

      return 2;
  }
}

await main();
