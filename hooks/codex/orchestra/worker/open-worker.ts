import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord } from '../../../shared/is-record.ts';
import { type Fields, field } from '../../../shared/files/read-record.ts';
import { openServer, type Server } from '../../transport/open-server.ts';
import { type Selection, verifyAccount } from '../roles/select-worker.ts';
import { matchesProvider, verifySelection } from './matches-provider.ts';
import { disableServers, verifyServers } from './disable-servers.ts';
import type { Invocation } from '../register.ts';

const DISABLED = [
  'plugins', 'hooks', 'apps', 'multi_agent', 'multi_agent_v2', 'memories', 'shell_tool',
] as const;

export interface Worker {
  readonly server: Server;
  readonly threadId: string;
  readonly close: () => Promise<void>;
}

interface Opening {
  readonly selection: Selection;
  readonly instructions: string;
  // A titled worker's thread stays in the client's history, its title ending in its state.
  readonly title?: string;
  // Codex's hosted web search, apart from the sandbox's network: disabled unless named.
  readonly webSearch?: string;
  readonly signal: AbortSignal;
  // The job's own cancellation, apart from its deadline.
  readonly cancel?: AbortSignal;
  readonly starting?: () => void;
  readonly started: (thread: string) => void;
  readonly ended?: (state: Ending) => void;
}

export type Ending = 'done' | 'failed' | 'cancelled';

// A worker ends done when its answer finished the job, cancelled when its job was cancelled
// before then, and failed otherwise; the job takes the state its caller hears here, which a
// titled thread's last title names.
export async function endWorker(
  worker: Pick<Worker, 'server' | 'threadId'>, task: Opening, isDone: boolean,
): Promise<void> {
  const { title, cancel } = task;
  let state: Ending = isDone ? 'done' : 'failed';

  if (!isDone && cancel?.aborted === true) {
    state = 'cancelled';
  }

  task.ended?.(state);

  if (title !== undefined) {
    // The ledger holds the job's state whatever Codex answers to the last title.
    await worker.server.call('thread/name/set', {
      threadId: worker.threadId, name: `${ title } · ${ state }`,
    }).catch(() => undefined);
  }
}

function independent(thread: unknown, isEphemeral: boolean): thread is Fields {
  return isRecord(thread) && thread.ephemeral === isEphemeral && thread.sessionId === thread.id
    && thread.forkedFromId === null && thread.parentThreadId === null
    && thread.attachedToThreadId === null;
}

export async function openWorker(
  request: Invocation,
  task: Opening,
  notify: (method: string, params: Fields) => void,
): Promise<Worker> {
  const { profile, env, desktopCli, session, initial, runtime } = request;
  const { model } = task.selection;
  const webSearch = task.webSearch ?? 'disabled';

  if (!['read-only', 'workspace-write', 'danger-full-access'].includes(request.mode)) {
    throw new Error('Unknown parent permissions');
  }

  const cwd = mkdtempSync(join(runtime, 'worker-'));
  const childEnv = { ...env, CODEX_HOME: profile };
  // The deadline cancels the calls that open a worker until its thread is asked for; later
  // calls check it between them, so the thread can still take its last title, and each call
  // keeps the app-server's own time limit.
  const opening = new AbortController();
  const forward = () => {
    opening.abort(task.signal.reason);
  };
  let connection: Server | undefined;
  let threadId: string | undefined;

  async function close(): Promise<void> {
    connection?.close();
    await connection?.stopped;
    rmSync(cwd, { recursive: true, force: true });
  }

  task.signal.addEventListener('abort', forward, { once: true });

  try {
    const args = [
      ...DISABLED.flatMap((feature) => ['--disable', feature]),
      '-c', 'agents.enabled=false', '-c', 'project_doc_max_bytes=0',
    ];
    const search = ['-c', `web_search=${ JSON.stringify(webSearch) }`];
    // A worker that searches first reads the session's own setting, on a server without its
    // override, and is then started again with it.
    const isSearching = webSearch !== 'disabled';
    const host = {
      env: childEnv, cwd, signal: opening.signal, cli: desktopCli ?? 'codex',
      args: isSearching ? args : [...args, ...search],
    };

    // An update can replace the desktop executable while the session is open.
    // Try PATH only if initialization failed, never after an isolation check.
    connection = await openServer(host, notify).catch((error: unknown) => {
      if (desktopCli === undefined) {
        throw error;
      }

      task.signal.throwIfAborted();
      host.cli = 'codex';

      return openServer(host, notify);
    });

    const first = await connection.call('config/read', { cwd });
    const overrides = disableServers(first.config);

    if (isSearching) {
      const { config: own } = await connection.call('config/read', { cwd: initial });

      if (!isRecord(own)) {
        throw new Error('Unverified parent, provider, service tier or tool isolation');
      }

      if (own.web_search === 'disabled') {
        throw new Error('Web search is off in this session\'s Codex config. '
          + 'Set web_search = "live" in config.toml to start a web-researcher');
      }
    }

    const isRestarted = overrides.length > 0 || isSearching;

    if (isRestarted) {
      connection.close();
      await connection.stopped;
      connection = await openServer({ ...host, args: [...args, ...search, ...overrides] }, notify);
    }

    const server = connection;
    const { thread: parent } = await server.call('thread/read', { threadId: session });
    const { config } = isRestarted ? await server.call('config/read', { cwd }) : first;
    const features = isRecord(config) ? config.features : undefined;

    if (!isRecord(parent) || parent.id !== session || typeof parent.cwd !== 'string'
      || !existsSync(parent.cwd) || realpathSync(parent.cwd) !== initial
      || parent.model !== request.model || parent.parentThreadId !== null
      || !isRecord(config) || !matchesProvider(config.model_provider, parent.modelProvider)
      || !isRecord(features) || DISABLED.some((key) => features[key] !== false)
      || !isRecord(config.agents) || config.agents.enabled !== false
      || config.web_search !== webSearch || disableServers(config).length > 0
      || config.service_tier !== null) {
      throw new Error('Unverified parent, provider, service tier or tool isolation');
    }

    const provider = field(parent, 'modelProvider');

    if (model !== request.model) {
      const { account } = await server.call('account/read', { refreshToken: false });

      verifyAccount(provider, account);
    }

    await verifySelection(server, provider, task.selection);

    const { signal, title } = task;
    const isEphemeral = title === undefined;

    // A thread/start the deadline cut off could leave a thread with no id to name.
    signal.removeEventListener('abort', forward);
    signal.throwIfAborted();
    task.starting?.();
    const started = await server.call('thread/start', {
      cwd, model, modelProvider: provider, approvalPolicy: 'never', sandbox: 'read-only',
      ephemeral: isEphemeral, baseInstructions: task.instructions,
    });

    if (started.cwd !== cwd || started.model !== model || started.modelProvider !== provider
      || started.serviceTier !== null || started.approvalPolicy !== 'never'
      || !isRecord(started.sandbox) || started.sandbox.type !== 'readOnly'
      || started.sandbox.networkAccess !== false || !independent(started.thread, isEphemeral)
      || started.thread.id === session
      || !Array.isArray(started.instructionSources) || started.instructionSources.length !== 0) {
      throw new Error('Cannot verify a clean read-only worker');
    }

    const thread = field(started.thread, 'id');

    threadId = thread;

    if (title !== undefined) {
      const name = `${ title } · running`;

      await server.call('thread/name/set', { threadId: thread, name });
      const { thread: saved } = await server.call('thread/read', { threadId: thread });

      if (!independent(saved, false) || saved.id !== thread || saved.name !== name) {
        throw new Error('Cannot verify persistent worker identity or title');
      }
    }

    signal.throwIfAborted();
    task.started(thread);
    await verifyServers(server, thread);
    signal.throwIfAborted();

    return { server, threadId: thread, close };
  } catch (error) {
    if (connection !== undefined && threadId !== undefined) {
      await endWorker({ server: connection, threadId }, task, false);
    }

    await close();

    throw error;
  } finally {
    task.signal.removeEventListener('abort', forward);
  }
}
