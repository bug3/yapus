import { writeSync } from 'node:fs';
import { join } from 'node:path';
import { describeSession } from '../../../shared/handoff/describe-session.ts';
import { readIntent } from '../../../shared/handoff/read-intent.ts';
import { quoteWord } from '../../../shared/shell/quote-word.ts';
import { parsePrompt } from '../../shared/remember/parse-prompt.ts';
import { text } from 'node:stream/consumers';
import { formatMessage } from '../../../shared/format-message.ts';
import { getFirstLine } from '../../../shared/get-first-line.ts';
import { getWithinLimit } from '../../../shared/get-within-limit.ts';
import {
  type InvalidState,
  resolveStateDirectory,
} from '../../../shared/state/resolve-state-directory.ts';
import { getOutcome, type Input, type Outcome } from '../../shared/remember/get-outcome.ts';

const PROGRAM = 'memento remember';
const LIMIT_SECONDS = 5;
const NOT_WRITTEN = 'the prompt is not remembered';
// A word that hands the task over, standing alone, so a noun such as
// "aktarım" hands nothing over; a Turkish verb may take its endings.
const OUTGOING = /(?<![\p{L}\p{N}])(?:devret\p{L}*|devred(?:elim|in|iyorum|er\p{L}*|ebilir\p{L}*)|aktar(?:ın|ınız|alım|sana|ır|ıyor\p{L}*|abilir\p{L}*|mak|man\p{L}*)?|handoff|hand\s+off)(?![\p{L}\p{N}])/iu;

async function main(): Promise<void> {
  try {
    const input = await getWithinLimit(readInput(), LIMIT_SECONDS);
    const late = `no input within ${ String(LIMIT_SECONDS) } seconds; ${ NOT_WRITTEN }`;

    stop(input === undefined ? { kind: 'failure', detail: late } : getAnswer(input));
  } catch (error) {
    stop({ kind: 'failure', detail: `crashed: ${ getFirstLine(error) }; tell the person` });
  }
}

async function readInput(): Promise<Input | InvalidState> {
  const stdinText = await text(process.stdin);
  const state = resolveStateDirectory(process.env.CLAUDE_PLUGIN_DATA, process.env);

  if (state.kind === 'invalid') {
    return state;
  }

  return {
    stdinText,
    dataDir: state.kind === 'resolved' ? state.path : undefined,
    projectRoot: process.env.CLAUDE_PROJECT_DIR,
    time: new Date().toISOString(),
  };
}

// The program's answer, or its failure when the state directory is invalid.
function getAnswer(input: Input | InvalidState): Outcome {
  if ('kind' in input) {
    return { kind: 'failure', detail: input.detail };
  }

  const outcome = getOutcome(input);

  if (outcome.kind === 'written' && input.projectRoot !== undefined) {
    showHandoff(input.stdinText, input.projectRoot);
  }

  return outcome;
}

// Only a request to hand the task to Codex, or to resume a conversation of
// either client, adds context to the Claude hook.
function showHandoff(raw: string, project: string): void {
  const parsed = parsePrompt(raw);

  if (parsed.kind !== 'prompt') {
    return;
  }

  const query = readIntent(parsed.prompt.text);

  const isOutgoing = /\bcodex\b/iu.test(parsed.prompt.text) && OUTGOING.test(parsed.prompt.text);

  if (!isOutgoing && query === undefined) {
    return;
  }

  const session = parsed.prompt.sessionId;
  const exclude = { client: 'claude', session } as const;
  const data = isOutgoing ? undefined
    : describeSession(project, { ...query, exclude }, process.env);
  const command = join(import.meta.dirname, '../handoff/main.ts');
  const plugin = quoteWord(process.env.CLAUDE_PLUGIN_DATA ?? '');
  const start = `node ${ quoteWord(command) } ${ session } --plugin-data ${ plugin }`;
  const additionalContext = isOutgoing
    ? `When the person asks to hand this task to Codex, save the verified step with ${ start } `
      + 'checkpoint TASK PROMPT_LINE SUMMARY NEXT [IDS] [-- CHECK]: a short name of the task, the '
      + `number of the line in .yapus/sessions/claude/*/*_${ session }.jsonl that holds the `
      + 'prompt the task came from, what is done and verified, the next action, the ids of the '
      + 'decisions of this session it rests on and a command, which it runs and records with its '
      + 'exit. It prints an id and a generation. Once no subagent of yours runs, hand the task '
      + `over with ${ start } release ID GENERATION and tell the person this session's id, ${
        session }. When they ask something else, leave these commands alone.`
    : [
      data ?? 'No matching Yapus session. Ask for a local source id.',
      `For a selected checkpoint use ${ start } claim ${ query?.client ?? 'FROM' } SESSION [TASK].`,
    ].join('\n');
  const output = { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext } };

  writeSync(process.stdout.fd, `${ JSON.stringify(output) }\n`);
}

// Always exit 0, an exemption from CODE-4 for this program alone: exit 2 at
// UserPromptSubmit blocks the prompt, and a log that cannot write must not
// lock the person out. Ordinary prompts leave stdout empty.
// writeSync, because process.exit can drop a pending write to a pipe.
// A write to stderr that throws is dropped, so the exit always runs.

function stop(outcome: Outcome): never {
  if (outcome.kind === 'failure') {
    try {
      writeSync(process.stderr.fd, `${ formatMessage(PROGRAM, outcome.detail) }\n`);
    } catch {
      // Nowhere left to say it; the prompt goes through.
    }
  }

  process.exit(0);
}

await main();
