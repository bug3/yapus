import { existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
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
// A writing worker keeps its shell, held by its sandbox.
const SHELL = 'shell_tool';
// The platforms where a writing worker's sandbox was measured to block a write outside it.
const PLATFORMS: readonly string[] = ['darwin'];
// The profile's instruction files, which Codex loads even with project_doc_max_bytes=0.
const GLOBAL_INSTRUCTIONS = ['AGENTS.override.md', 'AGENTS.md'] as const;
const MAX_INSTRUCTION_BYTES = 1024 * 1024;
// Codex uses Unicode White_Space. String.trim treats U+0085 and U+FEFF differently.
const HAS_CONTENT = /\P{White_Space}/v;

export const ISOLATION = 'isolation';

// A folder worker writes only in its cwd and roots, its temporary folder among them; no root
// and no cwd may be, hold or lie in a kept path or another job's folder.
export type Access = { readonly kind: 'read-only' }
  | { readonly kind: 'folder'; readonly cwd: string; readonly roots: readonly string[];
    readonly tmp: string; readonly kept: readonly string[]; readonly siblings: readonly string[] };

type Folder = Extract<Access, { kind: 'folder' }>;

export interface Worker {
  readonly title?: string;
  // An isolated worker's thread is ephemeral and takes no title, whatever its task names.
  readonly isIsolated?: boolean;
  readonly server: Server;
  readonly threadId: string;
  readonly close: () => Promise<void>;
}

interface Opening {
  // Records a verified replacement before thread/start and returns the revised title.
  readonly onFallback?: (selection: Selection) => string;
  readonly selection: Selection;
  readonly instructions: string;
  // A titled worker's thread stays in the client's history, its title ending in its state,
  // unless global instructions require an isolated thread.
  readonly title?: string;
  // Codex's hosted web search, apart from the sandbox's network: disabled unless named.
  readonly webSearch?: string;
  // Read-only when absent.
  readonly access?: Access;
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
  worker: Pick<Worker, 'server' | 'threadId' | 'title' | 'isIsolated'>,
  task: Opening, isDone: boolean,
): Promise<void> {
  const { cancel } = task;
  const title = worker.isIsolated === true ? undefined : worker.title ?? task.title;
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

function unverified(part: string): Error {
  return new Error(`Isolation unverified: ${ part }`, { cause: ISOLATION });
}

// Codex ignores whitespace-only files. Never send their contents to a job. An uncertain
// source takes the isolated path, and the client must still attest to an empty source list.
function hasGlobalInstructions(profile: string): boolean {
  return GLOBAL_INSTRUCTIONS.some((name) => {
    try {
      const file = join(profile, name);
      const found = lstatSync(file, { throwIfNoEntry: false });

      if (found === undefined) {
        return false;
      }

      return !found.isFile() || found.size > MAX_INSTRUCTION_BYTES
        || HAS_CONTENT.test(readFileSync(file, 'utf8'));
    } catch {
      return true;
    }
  });
}

// A dangling link also gives ENOENT from realpath, but its target is unknown.
function isMissing(path: string, error: unknown): boolean {
  if (!isRecord(error) || error.code !== 'ENOENT') {
    return false;
  }

  try {
    return lstatSync(path, { throwIfNoEntry: false }) === undefined;
  } catch {
    return false;
  }
}

// A path's on-disk form: the native real path of its nearest existing ancestor, links followed
// and letter case as the disk holds it, with the missing parts appended; undefined when a part
// exists but cannot be resolved.
function onDisk(path: string): string | undefined {
  const missing: string[] = [];
  let at = resolve(path);

  for (;;) {
    try {
      return join(realpathSync.native(at), ...missing);
    } catch (error) {
      if (!isMissing(at, error) || dirname(at) === at) {
        return undefined;
      }

      missing.unshift(basename(at));
      at = dirname(at);
    }
  }
}

// macOS's disk ignores letter case, so two spellings of one folder compare equal there.
function folded(path: string, platform: string): string {
  return platform === 'darwin' ? path.toLowerCase() : path;
}

function liesIn(path: string, folder: string): boolean {
  const way = relative(folder, path);

  return way === '' || (way !== '..' && !way.startsWith(`..${ sep }`) && !isAbsolute(way));
}

function onDiskAll(paths: readonly string[], part: string): string[] {
  return [...new Set(paths.map((path) => {
    const found = onDisk(path);

    if (found === undefined) {
      throw unverified(part);
    }

    return found;
  }))].sort();
}

function writableRoots(access: Folder): string[] {
  return onDiskAll([...access.roots, access.tmp], 'writable roots');
}

function keys(paths: readonly string[], platform: string): string {
  return [...new Set(paths.map((path) => folded(path, platform)))].sort().join('\0');
}

// Throws an error caused by ISOLATION unless the platform is one where the sandbox was
// measured and thread/start's reply holds the folder's cwd, exactly its writable roots, no
// network, both temporary folders excluded and no root reaching a kept path.
export function verifyAccess(started: Fields, access: Folder, platform: string): void {
  const { sandbox } = started;

  if (!PLATFORMS.includes(platform)) {
    throw unverified('platform');
  }

  if (started.approvalPolicy !== 'never') {
    throw unverified('approval policy');
  }

  const cwd = typeof started.cwd === 'string' ? onDisk(started.cwd) : undefined;
  const own = onDisk(access.cwd);

  if (cwd === undefined || own === undefined
    || folded(cwd, platform) !== folded(own, platform)) {
    throw unverified('cwd');
  }

  if (!isRecord(sandbox) || sandbox.type !== 'workspaceWrite') {
    throw unverified('sandbox');
  }

  const { writableRoots: given } = sandbox;

  if (!Array.isArray(given) || !given.every((root) => typeof root === 'string')) {
    throw unverified('writable roots');
  }

  const roots = onDiskAll(given, 'writable roots');

  if (keys(roots, platform) !== keys(writableRoots(access), platform)) {
    throw unverified('writable roots');
  }

  if (sandbox.networkAccess !== false) {
    throw unverified('network');
  }

  if (sandbox.excludeTmpdirEnvVar !== true || sandbox.excludeSlashTmp !== true) {
    throw unverified('temporary folders');
  }

  // A sibling may finish during thread/start. The checkout and Git directory must still exist.
  const siblings = onDiskAll(access.siblings, 'kept paths');
  const required = access.kept.map((path) => {
    try {
      return realpathSync.native(path);
    } catch {
      throw unverified('kept paths');
    }
  });
  const kept = [...required, ...siblings].map((path) => folded(path, platform));

  if ([cwd, ...roots].map((path) => folded(path, platform)).some((path) => kept.some((folder) =>
    liesIn(path, folder) || liesIn(folder, path)))) {
    throw unverified('kept paths');
  }
}

// A project layer Codex loads for the folder's thread, a trusted `.codex` folder in it, could
// turn the sandbox off or add a server after the checks; an untrusted one Codex disables.
function verifyLayers(layers: unknown): void {
  if (!Array.isArray(layers) || layers.some((layer) => !isRecord(layer) || !isRecord(layer.name)
    || (layer.name.type === 'project' && typeof layer.disabledReason !== 'string'))) {
    throw unverified('project config');
  }
}

function independent(thread: unknown, isEphemeral: boolean): thread is Fields {
  return isRecord(thread) && thread.ephemeral === isEphemeral && thread.sessionId === thread.id
    && thread.forkedFromId === null && thread.parentThreadId === null
    && thread.attachedToThreadId === null;
}

async function effectiveSelection(
  server: Server, origin: { readonly provider: string; readonly parent: string },
  selection: Selection,
): Promise<Selection> {
  const { provider, parent } = origin;
  let isAuthorized = true;

  if (selection.model !== parent) {
    try {
      const { account } = await server.call('account/read', { refreshToken: false });

      verifyAccount(provider, account);
    } catch (error) {
      if (selection.source !== 'default') {
        throw error;
      }

      isAuthorized = false;
    }
  }

  if (isAuthorized && await verifySelection(server, provider, selection) === 'available') {
    return selection;
  }

  const { model, effort } = selection;
  const fallback = { model: parent, effort };

  if (selection.source === 'default' && model !== parent
    && await verifySelection(server, provider, fallback) === 'available') {
    return fallback;
  }

  throw new Error(`The model and effort are not available: ${ model } ${ effort }`);
}

export async function openWorker(
  request: Invocation,
  task: Opening,
  notify: (method: string, params: Fields) => void,
): Promise<Worker> {
  const { profile, env, desktopCli, session, initial, runtime } = request;
  let { title } = task;
  const webSearch = task.webSearch ?? 'disabled';
  const access = task.access ?? { kind: 'read-only' };
  const isFolder = access.kind === 'folder';
  const disabled = DISABLED.filter((feature) => !isFolder || feature !== SHELL);
  const hasGlobal = hasGlobalInstructions(profile);
  const isIsolated = !isFolder && webSearch === 'disabled' && hasGlobal;

  if (!['read-only', 'workspace-write', 'danger-full-access'].includes(request.mode)) {
    throw new Error('Unknown parent permissions');
  }

  if (isFolder && !PLATFORMS.includes(process.platform)) {
    throw unverified('platform');
  }

  // The existing folder fallback returns a proposal or the runner's command. Explicit
  // isolation can serve a proposal but has no shell with which to write or run a check.
  if (isFolder && hasGlobal) {
    throw unverified('global instructions');
  }

  if (hasGlobal && webSearch !== 'disabled') {
    throw new Error('Cannot isolate web search from global Codex instructions. '
      + 'Use a Codex profile without global instructions for a web worker.');
  }

  // The server starts and reads its config in an empty folder of its own, so nothing a
  // project holds loads before the checks; a folder worker's thread alone takes its folder,
  // which is its caller's to keep or remove.
  const neutral = mkdtempSync(join(runtime, 'worker-'));
  const cwd = isFolder ? access.cwd : neutral;
  const childEnv = { ...env, CODEX_HOME: profile, ...isFolder ? { TMPDIR: access.tmp } : {} };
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

    rmSync(neutral, { recursive: true, force: true });
  }

  task.signal.addEventListener('abort', forward, { once: true });

  try {
    const args = [
      ...disabled.flatMap((feature) => ['--disable', feature]),
      '-c', 'agents.enabled=false', '-c', 'project_doc_max_bytes=0',
    ];
    const search = ['-c', `web_search=${ JSON.stringify(webSearch) }`];
    // A worker that searches first reads the session's own setting, on a server without its
    // override, and is then started again with it.
    const isSearching = webSearch !== 'disabled';
    const host = {
      env: childEnv, cwd: neutral, signal: opening.signal, cli: desktopCli ?? 'codex',
      args: isSearching ? args : [...args, ...search], isExperimental: isIsolated,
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

    const first = await connection.call('config/read', { cwd: neutral });
    const overrides = disableServers(first.config);

    if (isSearching) {
      const { config: own } = await connection.call('config/read', { cwd: initial });

      if (!isRecord(own)) {
        throw new Error('Unverified parent, provider or tool isolation');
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
    const { config } = isRestarted ? await server.call('config/read', { cwd: neutral }) : first;
    const features = isRecord(config) ? config.features : undefined;

    if (!isRecord(parent) || parent.id !== session || typeof parent.cwd !== 'string'
      || !existsSync(parent.cwd) || realpathSync(parent.cwd) !== initial
      || parent.model !== request.model || parent.parentThreadId !== null
      || !isRecord(config) || !matchesProvider(config.model_provider, parent.modelProvider)
      || !isRecord(features) || disabled.some((key) => features[key] !== false)
      || !isRecord(config.agents) || config.agents.enabled !== false
      || config.web_search !== webSearch || disableServers(config).length > 0) {
      throw new Error('Unverified parent, provider or tool isolation');
    }

    const provider = field(parent, 'modelProvider');
    const origin = { provider, parent: request.model };
    const selection = await effectiveSelection(server, origin, task.selection);
    const { model } = selection;

    if (model !== task.selection.model) {
      title = task.onFallback?.(selection) ?? title;
    }

    if (isIsolated) {
      // An isolated thread is ephemeral, so it cannot be named, not even by a fallback.
      title = undefined;
    }

    if (isFolder) {
      const { layers } = await server.call('config/read', { cwd, includeLayers: true });

      verifyLayers(layers);
    }

    const { signal } = task;
    const isEphemeral = title === undefined;

    // A thread/start the deadline cut off could leave a thread with no id to name.
    signal.removeEventListener('abort', forward);
    signal.throwIfAborted();
    task.starting?.();
    // Codex marks a workspace-write thread's undecided folder trusted in the profile and loads
    // its project config, servers among them, unless the thread names it untrusted.
    const sandbox = isFolder ? {
      sandbox: 'workspace-write', config: { sandbox_workspace_write: {
        writable_roots: writableRoots(access), network_access: false,
        exclude_slash_tmp: true, exclude_tmpdir_env_var: true,
      }, projects: { [onDisk(cwd) ?? cwd]: { trust_level: 'untrusted' } } },
    } : { sandbox: 'read-only' };
    // The empty developer instructions replace any the user's config holds.
    const isolation = isIsolated ? {
      isolatedDynamicTools: true, environments: [], developerInstructions: '',
    } : {};
    const started = await server.call('thread/start', {
      cwd, model, modelProvider: provider, approvalPolicy: 'never', ...sandbox,
      ephemeral: isEphemeral, baseInstructions: task.instructions, ...isolation,
    });

    if (isIsolated && started.isolatedDynamicTools !== true) {
      throw new Error('Cannot verify a clean read-only worker: '
        + 'Codex did not confirm a thread isolated from the global instructions');
    }

    if (isFolder) {
      verifyAccess(started, access, process.platform);
      const { layers } = await server.call('config/read', { cwd, includeLayers: true });

      verifyLayers(layers);
    } else if (started.approvalPolicy !== 'never' || started.cwd !== cwd
      || !isRecord(started.sandbox)
      || started.sandbox.type !== 'readOnly' || started.sandbox.networkAccess !== false) {
      throw new Error('Cannot verify a clean read-only worker');
    }

    if (started.model !== model || started.modelProvider !== provider
      || !independent(started.thread, isEphemeral) || started.thread.id === session
      || !Array.isArray(started.instructionSources) || started.instructionSources.length !== 0) {
      throw new Error(`Cannot verify a clean ${ isFolder ? 'writing' : 'read-only' } worker`);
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

    return {
      server, threadId: thread, close, ...title === undefined ? {} : { title },
      ...isIsolated ? { isIsolated } : {},
    };
  } catch (error) {
    if (connection !== undefined && threadId !== undefined) {
      await endWorker({
        server: connection, threadId, isIsolated, ...title === undefined ? {} : { title },
      }, task, false);
    }

    await close();

    throw error;
  } finally {
    task.signal.removeEventListener('abort', forward);
  }
}
