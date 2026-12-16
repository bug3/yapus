import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord } from '../../../shared/is-record.ts';
import { type Fields, field } from '../../../shared/files/read-record.ts';
import { openServer, type Server } from '../../transport/open-server.ts';
import { clientVersion } from '../../session/client-version.ts';
import { matchesProvider, verifySelection } from './matches-provider.ts';
import type { Invocation } from '../register.ts';

const DISABLED = [
  'plugins', 'hooks', 'apps', 'multi_agent', 'multi_agent_v2', 'memories', 'shell_tool',
] as const;

export interface Worker {
  readonly server: Server;
  readonly threadId: string;
  readonly close: () => Promise<void>;
}

export async function openWorker(
  request: Invocation,
  instructions: string,
  notify: (method: string, params: Fields) => void,
): Promise<Worker> {
  const { profile, env, client, session, model, initial, runtime } = request;

  if (!['read-only', 'workspace-write', 'danger-full-access'].includes(request.mode)) {
    throw new Error('Unknown parent permissions');
  }

  const cwd = mkdtempSync(join(runtime, 'worker-'));
  const childEnv = { ...env, CODEX_HOME: profile };
  const cli = 'codex';
  let connection: Server | undefined;

  async function close(): Promise<void> {
    connection?.close();
    await connection?.stopped;
    rmSync(cwd, { recursive: true, force: true });
  }

  try {
    const installed = execFileSync(cli, ['--version'], {
      env: childEnv, cwd, encoding: 'utf8', timeout: 5000,
    }).trim();

    if (clientVersion(installed) !== client) {
      throw new Error('Unavailable or incompatible Codex CLI. Verify its version and PATH');
    }

    const args = [
      ...DISABLED.flatMap((feature) => ['--disable', feature]),
      '-c', 'agents.enabled=false', '-c', 'web_search="disabled"', '-c', 'project_doc_max_bytes=0',
    ];
    const server = await openServer({ env: childEnv, cli, cwd, args }, notify);

    connection = server;

    const { thread: parent } = await server.call('thread/read', { threadId: session });
    const { config } = await server.call('config/read', { cwd });
    const features = isRecord(config) ? config.features : undefined;

    if (!isRecord(parent) || parent.id !== session || parent.cwd !== initial
      || parent.model !== model || parent.cliVersion !== client || parent.parentThreadId !== null
      || !isRecord(config) || !matchesProvider(config.model_provider, parent.modelProvider)
      || !isRecord(features) || DISABLED.some((key) => features[key] !== false)
      || !isRecord(config.agents) || config.agents.enabled !== false
      || config.web_search !== 'disabled' || !isRecord(config.mcp_servers)
      || Object.keys(config.mcp_servers).length > 0 || config.service_tier !== null) {
      throw new Error('Unverified parent, provider, service tier or tool isolation');
    }

    const provider = field(parent, 'modelProvider');

    await verifySelection(server, provider, request);

    const started = await server.call('thread/start', {
      cwd, model, modelProvider: provider, approvalPolicy: 'never', sandbox: 'read-only',
      ephemeral: true, baseInstructions: instructions,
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

    return { server, threadId: field(started.thread, 'id'), close };
  } catch (error) {
    await close();

    throw error;
  }
}
