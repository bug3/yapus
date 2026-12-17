import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { isRecord } from '../../../shared/is-record.ts';
import { type Fields, field } from '../../../shared/files/read-record.ts';
import { openServer, type Server } from '../../transport/open-server.ts';
import { clientVersion } from '../../session/client-version.ts';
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
  readonly signal: AbortSignal;
  readonly starting?: () => void;
  readonly started: (thread: string) => void;
}

async function findCli(request: Invocation, host: {
  readonly cwd: string; readonly env: NodeJS.ProcessEnv; readonly signal: AbortSignal;
}): Promise<string> {
  const { cwd, env, signal } = host;
  const candidates = request.desktopCli === undefined ? ['codex'] : [request.desktopCli, 'codex'];

  for (const cli of candidates) {
    try {
      const { stdout } = await promisify(execFile)(cli, ['--version'], {
        cwd, env, encoding: 'utf8', timeout: 5000, signal, killSignal: 'SIGKILL',
      });

      if (clientVersion(stdout) === request.client) {
        return cli;
      }
    } catch {
      signal.throwIfAborted();
      // A CLI on PATH can be missing or belong to a different release.
    }
  }

  throw new Error('Unavailable or incompatible Codex CLI. Verify its version and PATH');
}

export async function openWorker(
  request: Invocation,
  task: Opening,
  notify: (method: string, params: Fields) => void,
): Promise<Worker> {
  const { profile, env, client, session, initial, runtime } = request;
  const { model } = task.selection;

  if (!['read-only', 'workspace-write', 'danger-full-access'].includes(request.mode)) {
    throw new Error('Unknown parent permissions');
  }

  const cwd = mkdtempSync(join(runtime, 'worker-'));
  const childEnv = { ...env, CODEX_HOME: profile };
  let connection: Server | undefined;

  async function close(): Promise<void> {
    connection?.close();
    await connection?.stopped;
    rmSync(cwd, { recursive: true, force: true });
  }

  try {
    const options = { env: childEnv, cwd, signal: task.signal };
    const cli = await findCli(request, options);
    const args = [
      ...DISABLED.flatMap((feature) => ['--disable', feature]),
      '-c', 'agents.enabled=false', '-c', 'web_search="disabled"', '-c', 'project_doc_max_bytes=0',
    ];
    const host = { ...options, cli, args };

    connection = await openServer(host, notify);
    const first = await connection.call('config/read', { cwd });
    const overrides = disableServers(first.config);

    if (overrides.length > 0) {
      connection.close();
      await connection.stopped;
      connection = await openServer({ ...host, args: [...args, ...overrides] }, notify);
    }

    const server = connection;
    const { thread: parent } = await server.call('thread/read', { threadId: session });
    const { config } = overrides.length > 0 ? await server.call('config/read', { cwd }) : first;
    const features = isRecord(config) ? config.features : undefined;

    if (!isRecord(parent) || parent.id !== session || typeof parent.cwd !== 'string'
      || !existsSync(parent.cwd) || realpathSync(parent.cwd) !== initial
      || parent.model !== request.model || parent.cliVersion !== client
      || parent.parentThreadId !== null
      || !isRecord(config) || !matchesProvider(config.model_provider, parent.modelProvider)
      || !isRecord(features) || DISABLED.some((key) => features[key] !== false)
      || !isRecord(config.agents) || config.agents.enabled !== false
      || config.web_search !== 'disabled' || disableServers(config).length > 0
      || config.service_tier !== null) {
      throw new Error('Unverified parent, provider, service tier or tool isolation');
    }

    const provider = field(parent, 'modelProvider');

    if (model !== request.model) {
      const { account } = await server.call('account/read', { refreshToken: false });

      verifyAccount(provider, account);
    }

    await verifySelection(server, provider, task.selection);

    task.signal.throwIfAborted();
    task.starting?.();
    const started = await server.call('thread/start', {
      cwd, model, modelProvider: provider, approvalPolicy: 'never', sandbox: 'read-only',
      ephemeral: true, baseInstructions: task.instructions,
    });

    if (started.cwd !== cwd || started.model !== model || started.modelProvider !== provider
      || started.serviceTier !== null || started.approvalPolicy !== 'never'
      || !isRecord(started.sandbox) || started.sandbox.type !== 'readOnly'
      || started.sandbox.networkAccess !== false || !isRecord(started.thread)
      || started.thread.forkedFromId !== null || started.thread.parentThreadId !== null
      || started.thread.id === session || started.thread.ephemeral !== true
      || !Array.isArray(started.instructionSources) || started.instructionSources.length !== 0) {
      throw new Error('Cannot verify a clean read-only worker');
    }

    const threadId = field(started.thread, 'id');

    task.started(threadId);
    await verifyServers(server, threadId);

    return { server, threadId, close };
  } catch (error) {
    await close();

    throw error;
  }
}
