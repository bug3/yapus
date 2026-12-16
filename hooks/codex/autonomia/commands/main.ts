import { existsSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { parseHandover } from '../../../shared/afk/parse-handover.ts';
import { field, readRecord } from '../../../shared/files/read-record.ts';
import { getFirstLine } from '../../../shared/get-first-line.ts';
import { projectBase } from '../../../shared/history/machine-root.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import { isSafeId } from '../../../shared/is-safe-id.ts';
import { runtimePath } from '../../session/read-hook.ts';
import { requireOwners } from '../../session/require-owners.ts';
import { UNVERIFIED } from '../check-request.ts';
import { isAlive, loadState } from '../run/load-state.ts';
import { transition } from '../run/transition.ts';
import { location } from '../undo/location.ts';
import { undo } from '../undo/undo.ts';

function main(): string {
  const [command, ...args] = process.argv.slice(2);
  const { env } = process;
  const home = env.HOME ?? '';
  const runtime = runtimePath(home, env.CODEX_THREAD_ID ?? '');
  const stamp = readRecord(join(runtime, 'autonomia/active.json'));
  const cwd = field(stamp, 'initial');
  const project = projectIdentity(cwd, env);

  if (command !== 'afk' || project.id !== projectIdentity(process.cwd(), env).id) {
    throw new Error('Run afk in the current worktree');
  }

  const directory = join(projectBase(home), 'projects', project.id, 'autonomia');
  const runs = existsSync(directory) ? readdirSync(directory)
    .filter((id) => isSafeId(id) && existsSync(join(directory, id, 'run.json')))
    .map((id) => ({ id, state: readRecord(join(directory, id, 'run.json')) }))
    .filter(({ state }) => state.root === project.directory)
    .sort((a, b) => Number(b.state.start) - Number(a.state.start)) : [];

  if (args[0] === 'status') {
    return JSON.stringify(runs.map(({ id, state }) => ({
      id, phase: state.phase, deadline: state.deadline,
      report: join(directory, id, 'return.md'),
    })));
  }

  const request = parseHandover(`/afk ${ args.join(' ') }`);

  if (request?.kind !== 'word') {
    throw new Error(UNVERIFIED);
  }

  requireOwners(runtime, cwd, ['orchestra', 'memento', 'contextus', 'autonomia']);

  const file = join(runtime, 'autonomia/request.json');
  const confirmed = readRecord(file);
  const id = request.rest === '' ? runs[0]?.id : request.rest;

  if (id === undefined || !isSafeId(id) || !runs.some((run) => run.id === id)
    || confirmed.word !== request.word || confirmed.rest !== request.rest
    || confirmed.turn !== stamp.turn) {
    throw new Error('Use a fresh, explicit afk off or undo request for the selected run');
  }

  const target = { cwd, env, id };
  const where = location(target);
  const state = loadState(where);

  renameSync(file, join(runtime, 'autonomia/used.json'));

  if (request.word === 'off') {
    return transition(target, { kind: isAlive(state.controller) ? 'off' : 'lost' }).phase;
  }

  return `Restored ${ undo(target) }. Undo again to bring back the replaced state.`;
}

try {
  process.stdout.write(`${ main() }\n`);
} catch (error) {
  process.stderr.write(`Yapus AFK. ${ getFirstLine(error) }\n`);
  process.exitCode = 2;
}
