import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { field, readRecord } from '../../../shared/files/read-record.ts';
import { withLock } from '../../../shared/files/with-lock.ts';
import { writeRefusal } from '../../../shared/files/write-refusal.ts';
import { continueWork } from '../../../shared/handoff/continue-work.ts';
import { searchSessions } from '../../../shared/handoff/search-sessions.ts';
import { codexRuntime } from '../../../shared/store/layout/machine-store.ts';
import { jobEvidence } from '../../session/job-evidence.ts';
import { currentProject } from '../../session/current-project.ts';
import { oldHistory } from '../history/old-history.ts';
import { recordChoice } from '../record-choice.ts';
import { addLessonAsks, recordLesson } from '../record-lesson.ts';
import { prepareLayout } from './prepare-layout.ts';

const { env } = process;

async function main(): Promise<string> {
  const [action, ...args] = process.argv.slice(2);
  const session = env.CODEX_THREAD_ID ?? '';
  const home = env.HOME ?? '';
  const runtime = codexRuntime(env, session);
  const path = join(runtime, 'memento/active.json');

  if (!existsSync(path)) {
    throw new Error('Memento is inactive. Check the hooks in this thread');
  }

  const active = readRecord(path);
  const cwd = field(active, 'initial');
  const project = currentProject(cwd, env);

  if (active.format !== 1 || typeof active.turn !== 'string') {
    throw new Error('Verify the initial project and current Memento session');
  }

  const source = { session, home, runtime, env };

  if (action === 'record' && args[0] === 'lesson') {
    return recordLesson(source, project, args);
  }

  if (action === 'record') {
    return addLessonAsks(source, project.primary, recordChoice(source, project.primary, args));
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

    const current = { session, env, cwd, client: 'codex' } as const;

    if (operation === 'checkpoint' || operation === 'release') {
      // Admission holds the ledger lock while it debits work and publishes the job.
      // Keep the same ledger then work order through the ownership update.
      return withLock(join(runtime, 'orchestra'), () => continueWork({
        ...current, ...jobEvidence(runtime, env, session),
      }, args));
    }

    return continueWork(current, args);
  }

  throw new Error('Use organize, upgrade, record or handoff');
}

try {
  process.stdout.write(`${ await main() }\n`);
} catch (error) {
  process.stderr.write(`Memento failed. ${ writeRefusal(error, env) }\n`);
  process.exitCode = 2;
}
