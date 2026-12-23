import { openServer } from '../../../../hooks/codex/transport/open-server.ts';
import { isRecord } from '../../../../hooks/shared/is-record.ts';
import type { Lab } from '../make-lab.ts';
import { type Probe, type Script, startProvider } from '../start-provider.ts';

// What a hook gave the client in a turn: feedback is the reason of a denial or a block, context
// goes to the model alone and warning to the person alone.
export interface HookEntry {
  readonly turn: number;
  readonly event: string;
  readonly kind: string;
  readonly text: string;
}

interface Options {
  // Each prompt is a user turn of its own.
  readonly prompts: readonly string[];
  readonly install: (lab: Lab) => void;
  readonly sandbox?: 'workspace-write' | 'danger-full-access';
}

const TURN_TIMEOUT = 30000;

// One session with a user turn for each prompt, through the app-server that the interactive
// client uses, with the hooks' entries and the milliseconds of each turn.
export async function runTurns(
  lab: Lab,
  script: Script,
  options: Options,
): Promise<Probe & { entries: HookEntry[]; elapsed: number[] }> {
  const provider = await startProvider(lab, script);
  const entries: HookEntry[] = [];
  const elapsed: number[] = [];
  let ended = Promise.withResolvers<undefined>();

  try {
    options.install(lab);

    const server = await openServer(lab, (method, params) => {
      if (method === 'hook/completed' && isRecord(params.run)) {
        const { eventName, entries: given } = params.run;

        entries.push(...(Array.isArray(given) ? given : []).filter(isRecord).map((entry) => ({
          turn: elapsed.length, event: String(eventName), kind: String(entry.kind),
          text: String(entry.text),
        })));
      }

      if (method === 'turn/completed') {
        ended.resolve(undefined);
      }
    });

    try {
      const { thread } = await server.call('thread/start', {
        cwd: lab.cwd, approvalPolicy: 'never', sandbox: options.sandbox ?? 'workspace-write',
        config: { bypass_hook_trust: true },
      });
      const threadId = isRecord(thread) ? thread.id : undefined;

      for (const text of options.prompts) {
        const start = performance.now();
        const timer = setTimeout(() => {
          ended.reject(new Error(`The turn did not end within ${ String(TURN_TIMEOUT) } ms`));
        }, TURN_TIMEOUT);

        ended = Promise.withResolvers<undefined>();
        await server.call('turn/start', { threadId, input: [{ type: 'text', text }] });
        await ended.promise;
        clearTimeout(timer);
        elapsed.push(Math.round(performance.now() - start));
      }
    } finally {
      server.close();
      await server.stopped;
    }

    return { ...provider, entries, elapsed };
  } finally {
    provider.close();
  }
}
