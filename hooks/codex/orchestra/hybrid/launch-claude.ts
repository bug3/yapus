import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { getFirstLine } from '../../../shared/get-first-line.ts';
import { limits } from '../../../shared/orchestra/limits.ts';
import { isHybridOn } from '../../../shared/settings/hybrid/is-hybrid-on.ts';
import { codexStateRoot } from '../../../shared/store/layout/machine-store.ts';
import { allowsClaude, readSessionRun } from '../../autonomia/afk/read-session-run.ts';
import type { Fields } from '../../../shared/files/read-record.ts';
import { currentSlot } from '../jobs/current-slot.ts';
import type { Jobs } from '../jobs/dispatch.ts';
import { CAPACITY, reserve, settle } from '../jobs/ledger.ts';
import { isSameChange } from '../review/is-same-change.ts';
import type { Invocation } from '../register.ts';
import { askClaude, checkSubscription } from './ask-claude.ts';
import { proposal } from './proposal.ts';
import { prepareClaude } from './prepare-claude.ts';
import { watchRun } from './watch-run.ts';

const DISABLED = 'Claude hybrid mode is off or unreadable. Continue with Codex';

function refusal({ env, session }: Invocation): string | undefined {
  const root = codexStateRoot(env);

  if (!isHybridOn(root, session)) {
    return DISABLED;
  }

  if (!allowsClaude(root, session)) {
    return 'Claude blocked by the AFK run. Check --no-nested, the deadline and run state';
  }

  return undefined;
}

interface Job {
  readonly initial: ReturnType<typeof readSessionRun>;
  readonly id: string;
  readonly directory: string;
  readonly generation: number;
  readonly signal: AbortSignal;
}

export function launchClaude(request: Invocation, jobs: Jobs, limit: number): Fields {
  const initial = readSessionRun(codexStateRoot(request.env), request.session);
  const blocked = refusal(request);

  if (blocked !== undefined) {
    return { state: 'failed', verdict: 'BLOCKED', text: blocked };
  }

  const { args, runtime, call } = request;
  const directory = join(runtime, 'orchestra');
  const task = prepareClaude(request);
  const { use, change } = task;
  const slot = currentSlot(request);
  const generation = slot?.generation ?? 1;
  const { id, kind } = reserve(directory, {
    call, role: 'claude', use, generation, tree: change.tree, paths: change.paths,
    ...typeof args.base === 'string' ? { base: args.base } : {},
    ...change.content === undefined ? {} : { content: change.content },
    limit, capacity: CAPACITY, ...slot === undefined ? {} : { slot },
  });

  if (kind === 'reserved') {
    const controller = new AbortController();

    jobs.set(id, controller);
    void execute(request, task, { directory, id, generation, initial, signal: controller.signal })
      .catch((error: unknown) => {
        process.stderr.write(`Claude job state unresolved. ${ getFirstLine(error) }\n`);
      }).finally(() => jobs.delete(id));
  }

  return { id, state: kind };
}

async function execute(
  request: Invocation, task: ReturnType<typeof prepareClaude>, job: Job,
): Promise<void> {
  const { directory, id, generation, signal } = job;
  let cwd: string | undefined;
  let watch: ReturnType<typeof watchRun> | undefined;

  try {
    watch = watchRun(codexStateRoot(request.env), request.session, job);
    const { check, signal: stopped } = watch;
    const admit = () => {
      check();
      const blocked = refusal(request);

      if (blocked !== undefined) {
        throw new Error(blocked);
      }
    };

    check();
    cwd = mkdtempSync(join(directory, 'claude-'));
    const env = { ...request.env, ...request.claudeEnv };
    const place = { cwd, env, signal: stopped };

    await checkSubscription(place);
    admit();

    // Git can take seconds in a large repository. The CLI waits three seconds for its input,
    // and another process two for the ledger, so nothing below reads the sources again.
    if (!isSameChange(task.change, prepareClaude(request).change)) {
      throw new Error('The sources changed before sending. Start again');
    }

    const answer = await askClaude(place, {
      ...task,
      started(send) {
        const transmit = () => {
          admit();
          send();
        };

        if (!settle(directory, id, { generation, state: 'running', sent: true, transmit })) {
          throw new Error('Lost Claude job reservation');
        }
      },
    });

    // A change of the sources from here on is told with the answer, which stays readable.
    check();

    if (task.use === 'hands') {
      const proposalFolder = join(directory, `proposal-${ id }`);
      const text = proposal(answer, task.files ?? [], proposalFolder);

      try {
        settle(directory, id, {
          generation, state: 'completed', verdict: 'PROPOSAL', text, proposalFolder,
          transmit: check,
        });
      } catch (error) {
        rmSync(proposalFolder, { recursive: true, force: true });

        throw error;
      }
    } else {
      settle(directory, id, {
        generation, state: 'completed', verdict: 'DONE', transmit: check,
        ...shorten(answer, join(directory, `answer-${ id }.md`)),
      });
    }
  } catch (error) {
    const cause: unknown = watch?.signal.aborted === true ? watch.signal.reason : error;

    settle(directory, id, {
      generation, state: signal.aborted ? 'cancelled' : 'failed',
      verdict: 'BLOCKED', text: `${ getFirstLine(cause) }. Continue with Codex`,
    });
  } finally {
    watch?.close();

    if (cwd !== undefined) {
      rmSync(cwd, { recursive: true, force: true });
    }
  }
}

// An answer over the cap of every worker's return stays whole in a file, and its text is cut.
function shorten(answer: string, file: string): { text: string; shortened?: true } {
  const { returnCharacters } = limits;

  if (answer.length <= returnCharacters) {
    return { text: answer };
  }

  writeFileSync(file, answer, { mode: 0o600 });

  return { shortened: true, text: `${ answer.slice(0, returnCharacters).toWellFormed() }\n\n`
    + `Cut at ${ String(returnCharacters) } characters. The whole answer is in ${ file }` };
}
