import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { field, readRecord } from '../../../shared/files/read-record.ts';
import { getFirstLine } from '../../../shared/get-first-line.ts';
import { continueWork } from '../../../shared/handoff/continue-work.ts';
import { searchSessions } from '../../../shared/handoff/search-sessions.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import { jobEvidence } from '../../session/job-evidence.ts';
import { runtimePath } from '../../session/read-hook.ts';
import { oldHistory } from '../history/old-history.ts';
import { recordChoice } from '../record-choice.ts';
import { prepareLayout } from './prepare-layout.ts';

async function main(): Promise<string> {
  const [action, ...args] = process.argv.slice(2);
  const { env } = process;
  const session = env.CODEX_THREAD_ID ?? '';
  const home = env.HOME ?? '';
  const runtime = runtimePath(home, session);
  const path = join(runtime, 'memento/active.json');

  if (!existsSync(path)) {
    throw new Error('Memento is inactive. Check the hooks in this thread');
  }

  const active = readRecord(path);
  const cwd = field(active, 'initial');
  const project = projectIdentity(cwd, env);

  if (active.format !== 1 || typeof active.turn !== 'string'
    || projectIdentity(process.cwd(), env).id !== project.id) {
    throw new Error('Verify the initial project and current Memento session');
  }

  const source = { session, home, runtime, env };

  if (action === 'record') {
    return recordChoice(source, project.primary, args);
  }

  if (action === 'organize' || action === 'upgrade') {
    return prepareLayout(source, project.primary, {
      action, ...args[0] === undefined ? {} : { accepted: args[0] },
    });
  }

  if (action === 'handoff') {
    const [operation, client, id] = args;

    if (operation === 'history' && (client === 'claude' || client === 'codex')) {
      const query = { client, ...id === undefined ? {} : { id } } as const;

      if (id !== undefined && searchSessions(cwd, query, env).length > 0) {
        return continueWork({ session, env, cwd, client: 'codex' }, ['show', client, id]);
      }

      return oldHistory(cwd, env, query);
    }

    const job = ['checkpoint', 'release'].includes(operation ?? '')
      ? jobEvidence(runtime, home, session) : {};

    return continueWork({ session, env, cwd, client: 'codex', ...job }, args);
  }

  throw new Error('Use organize, upgrade, record or handoff');
}

try {
  process.stdout.write(`${ await main() }\n`);
} catch (error) {
  process.stderr.write(`Memento failed. ${ getFirstLine(error) }\n`);
  process.exitCode = 2;
}
