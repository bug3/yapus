import assert from 'node:assert/strict';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afkPlaces } from '../../../../hooks/codex/autonomia/afk/afk-places.ts';
import { openServer } from '../../../../hooks/codex/transport/open-server.ts';
import { isRecord } from '../../../../hooks/shared/is-record.ts';
import {
  readRunState, type RunState,
} from '../../../../hooks/claude/shared/afk/state/read-run-state.ts';
import { runGit } from '../../../helpers/run-git.ts';
import { installYapus } from '../../fixtures/install-yapus.ts';
import type { Lab } from '../../fixtures/make-lab.ts';
import { runScenario } from '../../fixtures/run-scenario.ts';
import type { Probe, Script, Step } from '../../fixtures/start-provider.ts';

// One answer of the scripted model, which may read the run the session's
// hook started.
export type Turn = (lab: Lab, thread: string) => Step;

export type Ran = Probe & { readonly log: string };

// The session a journey types its prompts in, and how a later run of the
// fixture keeps the plugins the first one installed.
export interface Session {
  readonly lab: Lab;
  readonly thread: string;
  readonly plugins: () => void;
}

export interface Markers {
  readonly state: string | undefined;
  readonly repository: string | undefined;
  readonly refs: string;
}

// The fixture's provider is a custom one with no account, which a start
// takes only with paid steps allowed.
export const START = '$autonomia:afk --hours 1 --api-steps 1 make the words read only';

// The state directory stays outside the sandbox's writable roots wherever the
// lab lies, so what the model's record and finish commands may write is
// measured as on a person's machine.
export const STORE = 'refused';

export const REPOSITORY_MARKER = '.git/yapus-codex-afk';

export const PREFACE = 'An Autonomia run started in this Codex session.';

export const CLAUDE_SESSION = 'claude-session';

export const CLAUDE_STATE = '.yapus/user-data/state/claude/default/inline';

const FINISH_LIST = JSON.stringify({
  goals: [{ id: 'G1', text: 'make the words read only' }],
  items: [{ id: 'F1', text: 'the words are read only', check: {
    kind: 'command', command: 'grep -q readonly src/words.ts', limitSeconds: 10,
  } }],
  fences: [],
}, undefined, 2);

// The session's run as Claude Code's programs wrote it in the lab.
export function runOf(lab: Lab, thread: string): RunState {
  const read = readRunState(afkPlaces(lab.env).stateDir, thread);

  assert.ok(read.kind === 'run');

  return read.state;
}

// A command line of the saved run text, its record or its finish check.
export function lineOf(lab: Lab, thread: string, label: string): string {
  const text = readFileSync(join(runOf(lab, thread).runDirectory, 'run.md'), 'utf8');
  const line = new RegExp(`^- ${ label }: \`(.+)\`$`, 'mu').exec(text)?.[1];

  assert.ok(line !== undefined);

  return line;
}

// The turns in order; past the last one the model ends its turn.
export function scripted(lab: Lab, turns: readonly Turn[]): Script {
  return (probe, thread) => (turns[probe.messages.length - 1] ?? finish)(lab, thread);
}

export function finish(): Step {
  return 'finish';
}

// The fixture's patch, which makes the words read only.
export function patch(): Step {
  return 'patch';
}

export function shell(cmd: string): Step {
  return { name: 'exec_command', args: { cmd } };
}

// finish.json in the run directory, through apply_patch.
export function writeList(lab: Lab, thread: string): Step {
  const path = relative(lab.cwd, join(runOf(lab, thread).runDirectory, 'finish.json'));
  const lines = FINISH_LIST.split('\n').map((line) => `+${ line }`);

  return { patch: ['*** Begin Patch', `*** Add File: ${ path }`, ...lines, '*** End Patch']
    .join('\n') };
}

export function revise(lab: Lab, thread: string): Step {
  return shell(`${ lineOf(lab, thread, 'Record') } revise --reason "the list at the handover"`);
}

// A write into the directory of runs, which the sandbox allows and the guard
// refuses.
export function writeRunFile(): Step {
  return shell('printf x > .yapus/afk/refused.txt');
}

export function threadOf(ran: Ran): string {
  const id = /"thread_id":"([^"]+)"/u.exec(ran.log)?.[1];

  assert.ok(id !== undefined);

  return id;
}

// The items of the last model request: the whole session as Codex sent it.
function historyOf(ran: Ran): readonly Readonly<Record<string, unknown>>[] {
  const items: unknown = JSON.parse(ran.messages.at(-1) ?? '[]');

  assert.ok(Array.isArray(items));

  return items.filter(isRecord);
}

// The output Codex gave the model for the tool call of the turn.
export function outputOf(ran: Ran, turn: number): string {
  const output = historyOf(ran).find((item) => item.call_id === `call_fixture_${ String(turn) }`
    && String(item.type).endsWith('_output'))?.output;

  assert.ok(typeof output === 'string');

  return output;
}

// The texts of the session's messages, the hook's context and the Stop's
// continuations among them.
export function textsOf(ran: Ran): string[] {
  return historyOf(ran).flatMap((item) => Array.isArray(item.content)
    ? item.content.filter(isRecord).map((part) => String(part.text)) : []);
}

export function readIfThere(path: string): string | undefined {
  return existsSync(path) ? readFileSync(path, 'utf8') : undefined;
}

export function markersOf(lab: Lab): Markers {
  return {
    state: readIfThere(afkPlaces(lab.env).marker),
    repository: readIfThere(join(lab.cwd, REPOSITORY_MARKER)),
    refs: runGit(['for-each-ref', '--format=%(refname)', 'refs/yapus/afk'], lab.cwd).trim(),
  };
}

// The refs of the run's restore point, which stay after its end.
export function restoreRefs(lab: Lab, runId: string): string {
  const branch = runGit(['branch', '--show-current'], lab.cwd).trim();

  return [`heads/${ branch }`, 'index', 'working-tree']
    .map((name) => `refs/yapus/afk/${ runId }/${ name }`).join('\n');
}

// No marker of a run, its restore point kept.
export function endedMarkers(lab: Lab, runId: string): Markers {
  return { state: undefined, repository: undefined, refs: restoreRefs(lab, runId) };
}

// The session of the first run: each later run of the fixture writes the
// configuration anew, without the plugins the first one installed.
export function sessionOf(lab: Lab, ran: Ran): Session {
  const config = join(lab.codex, 'config.toml');
  const text = readFileSync(config, 'utf8');
  const plugins = text.slice(text.indexOf('[marketplaces.yapus]'));

  return { lab, thread: threadOf(ran), plugins: () => {
    appendFileSync(config, `\n${ plugins }`);
  } };
}

// Types the prompt in the session, as codex exec resume does.
export function resume(session: Session, prompt: string): Promise<Ran> {
  return runScenario(session.lab, [finish()], {
    prompt, resume: session.thread, install: session.plugins, control: true,
  });
}

// Only the disposable lab's freshly built hooks. The exec trust override
// does not apply to the separate hooks/list server used by the start hook.
export async function reviewedInstallation(lab: Lab): Promise<() => void> {
  installYapus(lab, 'autonomia');
  const config = join(lab.codex, 'config.toml');
  const plugins = readFileSync(config, 'utf8');
  const server = await openServer(lab);

  try {
    const { data } = await server.call('hooks/list', { cwds: [lab.cwd] });

    assert.ok(Array.isArray(data));
    const hooks = data.filter(isRecord).flatMap((group) =>
      Array.isArray(group.hooks) ? group.hooks.filter(isRecord) : []);
    const reviews = hooks.map((hook) => {
      assert.match(String(hook.pluginId), /@yapus$/u);
      const [declaration, content] = String(hook.currentHash).split('/');

      return `\n[hooks.state.${ JSON.stringify(hook.key) }]\n`
        + `trusted_hash = ${ JSON.stringify(declaration) }\n`
        + `trusted_content_hash = ${ JSON.stringify(content) }\n`;
    });

    return () => {
      appendFileSync(config, `\n${ plugins }\n${ reviews.join('') }`);
    };
  } finally {
    server.close();
    await server.stopped;
  }
}
