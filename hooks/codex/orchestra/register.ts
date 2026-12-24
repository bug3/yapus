import { createHash } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { basename, isAbsolute, join, resolve, sep } from 'node:path';
import { isRecord } from '../../shared/is-record.ts';
import { codexRuntime } from '../../shared/store/layout/machine-store.ts';
import type { Hook } from '../session/read-hook.ts';
import { type Fields, field, readRecord } from '../../shared/files/read-record.ts';
import { context, deny, isActive } from '../session/run-hook.ts';
import { writeRecord } from '../../shared/files/write-record.ts';
import { nativeAgent } from '../package/agents/native-agent.ts';
import { CAPACITY } from './jobs/ledger.ts';
import { hybridRules } from './hybrid/hybrid-rules.ts';
import { type SessionEnv, sessionEnv } from './hybrid/session-env.ts';
import { admitNative, isNative } from './native-role.ts';

const PREFIX = 'mcp__yapus_orchestra__';
const META = '_meta';
const TURN = 'x-codex-turn-metadata';
// From an installed plugin's root, plugins/cache/yapus/<plugin>/<version>, to
// the Codex home it is installed in.
const HOME_FROM_PLUGIN = '../../../../..';
// The profile is checked against the place of the session's transcript.
const NO_TRANSCRIPT = 'Orchestra cannot tell this session\'s Codex profile: the session keeps no '
  + 'transcript, as under codex exec --ephemeral. Start it without --ephemeral.';

export interface Invocation {
  readonly call: string;
  readonly args: Fields;
  readonly name: string;
  readonly session: string;
  readonly initial: string;
  readonly runtime: string;
  readonly profile: string;
  readonly transcript?: string;
  readonly plugin: string;
  readonly model: string;
  readonly effort: string;
  readonly desktopCli?: string;
  // What a Claude task takes from the session's environment, on the start of one alone.
  readonly claudeEnv?: SessionEnv;
  readonly mode: string;
  readonly env: NodeJS.ProcessEnv;
}

function hash(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function fingerprint(args: unknown): string {
  return hash(JSON.stringify(canonical(args)));
}

function canonical(part: unknown): unknown {
  if (Array.isArray(part)) {
    return part.map(canonical);
  }

  if (isRecord(part)) {
    return Object.fromEntries(Object.keys(part).sort().map((key) => [key, canonical(part[key])]));
  }

  return part;
}

export function register(hook: Hook): Fields | undefined {
  const { input, runtime, event, initial, root, version } = hook;

  if (event === 'SessionStart') {
    return context(event, [
      'Yapus Orchestra is active. Do quick, decided one-file work with one check here.',
      'For standard work edit known lines directly. Give independent work to managed roles, '
        + `up to ${ String(CAPACITY) } at a time, and go on with your own while they run.`,
      'For deep work write a plan, review shared or public changes and schedule disjoint slices.',
      'After two failed checks or a REWORK on a repair, treat the work as deep. '
        + 'Never split to bypass a limit.',
      'Go on until the request is met and checked, and name each reversible assumption you take. '
        + 'Ask the person before a change of scope, a step that cannot be undone or a decision '
        + 'that is theirs.',
      'Use the Orchestra MCP start tool and poll result with its job id.',
      'Only with the person present and no run active, '
        + `spawn_agent may start ${ nativeAgent.operator.name }.`,
      'When spawn_agent takes task_name, use a distinct name of lowercase letters, digits and _.',
      'On macOS builder and finisher commit in a job folder and runner runs its check there.',
      'Land a job with its land command, or apply the patch it proposes, then check the work '
        + 'and have it reviewed.',
      'Under workspace-write a land command writes .git and asks for approval. Report a refusal.',
      'Use the status skill to run a named check. Use original MCP approvals for other tools.',
      'Only an independent APPROVE on the current diff counts. Do not expose prior conversations.',
      ...hybridRules(hook.env, hook.session),
    ].join('\n'));
  }

  if (event !== 'PreToolUse' || typeof input.tool_name !== 'string') {
    return undefined;
  }

  const tool = input.tool_name;

  if (isNative(tool)) {
    return admitNative(hook);
  }

  if (!tool.startsWith(PREFIX)) {
    return undefined;
  }

  const active = join(runtime, 'orchestra', 'active.json');
  const receipt = existsSync(active) ? readRecord(active) : undefined;
  const turn = field(input, 'turn_id');

  if (receipt?.turn !== turn || receipt.version !== version || receipt.initial !== initial
    || !isRecord(input.tool_input) || input.agent_id !== undefined) {
    return deny('Missing Orchestra startup or user turn. Verify hooks and restart.');
  }

  if (input.transcript_path === undefined || input.transcript_path === null) {
    return deny(NO_TRANSCRIPT);
  }

  const call = field(input, 'tool_use_id');
  const plugin = realpathSync(root);
  const profile = resolve(plugin, HOME_FROM_PLUGIN);
  const reported = field(input, 'transcript_path');
  const transcript = existsSync(reported) ? realpathSync(reported) : reported;

  if (!transcript.startsWith(join(profile, 'sessions') + sep)) {
    return deny('Cannot identify the active Codex profile. Check the local plugin installation.');
  }

  const registered = {
    format: 1, call, initial, root: plugin, profile, turn, epoch: receipt.epoch,
    name: tool.slice(PREFIX.length), fingerprint: fingerprint(input.tool_input),
    ...tool === `${ PREFIX }reconnect` ? { transcript } : {},
    model: field(input, 'model'),
    desktopCli: hook.env.CODEX_APP_RUNTIME_CLI_PATH,
    ...input.tool_input.role === 'claude' ? { claudeEnv: sessionEnv(hook.env) } : {},
  };

  writeRecord(join(runtime, 'orchestra', 'calls', hash(call)), registered);

  return undefined;
}

export function invocation(params: Fields, env: NodeJS.ProcessEnv): Invocation {
  const meta = params[META];
  const args = params.arguments;

  if (!isRecord(meta) || !isRecord(args) || !isRecord(meta[TURN])) {
    throw new Error('Missing Codex call metadata');
  }

  const turn = meta[TURN];
  const session = field(meta, 'sessionId');
  const call = field(meta, 'callId');
  const name = field(params, 'name');
  const plugin = realpathSync(env.PLUGIN_ROOT ?? '');
  // Codex gives its stdio server no CODEX_HOME, which the hook that registered
  // the call has: without it the server would look in the default profile.
  const home = { ...env, CODEX_HOME: env.CODEX_HOME ?? resolve(plugin, HOME_FROM_PLUGIN) };
  const runtime = codexRuntime(home, session);
  const path = join(runtime, 'orchestra', 'calls', hash(call));

  if (!existsSync(path)) {
    throw new Error('No matching PreToolUse registration. Verify /hooks');
  }

  const request = readRecord(path);
  const initial = field(request, 'initial');
  const receipt = readRecord(join(runtime, 'orchestra', 'active.json'));
  const workspaces = isRecord(turn.workspaces) ? Object.keys(turn.workspaces) : [];
  const hasProject = workspaces.some((workspace) => isAbsolute(workspace)
    && existsSync(workspace) && realpathSync(workspace) === initial);

  if (request.format !== 1 || request.call !== call || request.name !== name
    || request.root !== plugin || request.fingerprint !== fingerprint(args)
    || !isActive(runtime, 'orchestra', initial) || request.epoch !== receipt.epoch
    || request.turn !== receipt.turn || request.turn !== turn.turn_id
    || meta.plugin_id !== 'orchestra@yapus' || meta.threadId !== session
    || turn.session_id !== session || turn.thread_id !== session || request.model !== turn.model
    || !hasProject) {
    throw new Error('Mismatched project, thread, turn, tool or call');
  }

  // The desktop exports its executable to hooks, but not to the stdio server.
  // Only the matching hook registration can supply it, never tool arguments.
  const { desktopCli, claudeEnv } = request;

  return {
    args, name, session, call, initial, runtime, plugin, env: home,
    ...typeof request.transcript === 'string' ? { transcript: request.transcript } : {},
    ...typeof desktopCli === 'string' && isAbsolute(desktopCli)
      && ['codex', 'codex.exe'].includes(basename(desktopCli)) ? { desktopCli } : {},
    ...isRecord(claudeEnv) ? { claudeEnv: sessionEnv(claudeEnv) } : {},
    profile: field(request, 'profile'), model: field(turn, 'model'),
    effort: field(turn, 'reasoning_effort'), mode: field(turn, 'sandbox_mode'),
  };
}
