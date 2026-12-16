import { getFirstLine } from '../../../shared/get-first-line.ts';
import { continueWork } from '../../../shared/handoff/continue-work.ts';
import { isSafeId } from '../../../shared/is-safe-id.ts';
import { readLimit } from '../../../shared/settings/read-limit.ts';
import { countLaunches } from '../../shared/gates/launch/admit-launch.ts';
import { resolveStateDirectory } from '../../../shared/state/resolve-state-directory.ts';

try {
  const [session, ...args] = process.argv.slice(2);
  const { env } = process;
  const cwd = env.CLAUDE_PROJECT_DIR ?? process.cwd();
  const settings = resolveStateDirectory(env.CLAUDE_PLUGIN_DATA, env);

  if (!isSafeId(session)) {
    throw new Error('Give the current session id');
  }

  const limit = settings.kind === 'resolved' ? readLimit(settings.path, session) : undefined;
  const budget = limit?.kind === 'value' && settings.kind === 'resolved'
    ? { remaining: Math.max(0, limit.value - countLaunches(settings.path, session)) } : {};
  const text = continueWork({ client: 'claude', cwd, session, env, ...budget }, args);

  process.stdout.write(`${ text }\n`);
} catch (error) {
  process.stderr.write(`Memento handoff failed. ${ getFirstLine(error) }\n`);
  process.exitCode = 2;
}
