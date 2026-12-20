import { join } from 'node:path';
import { field, readRecord } from '../../../shared/files/read-record.ts';
import { writeRefusal } from '../../../shared/files/write-refusal.ts';
import { codexRuntime } from '../../../shared/store/layout/machine-store.ts';
import { currentProject } from '../../session/current-project.ts';
import { afkPlaces } from '../afk/afk-places.ts';
import { readStatus } from './read-status.ts';

const { env } = process;

// The afk skill's program shows the session's run; the autonomia hook
// starts, ends and undoes a run from the typed $autonomia:afk.
function main(): string {
  const [command, word, ...rest] = process.argv.slice(2);
  const session = env.CODEX_THREAD_ID ?? '';
  const stamp = readRecord(join(codexRuntime(env, session), 'autonomia/active.json'));

  currentProject(field(stamp, 'initial'), env);

  if (command !== 'afk' || word !== 'status' || rest.length > 0) {
    throw new Error('Append status; the autonomia hook acts on a typed $autonomia:afk, '
      + '$autonomia:afk off and $autonomia:afk undo');
  }

  return JSON.stringify(readStatus(afkPlaces(env).stateDir, session));
}

try {
  process.stdout.write(`${ main() }\n`);
} catch (error) {
  process.stderr.write(`Yapus AFK. ${ writeRefusal(error, env) }\n`);
  process.exitCode = 2;
}
