import { join } from 'node:path';
import { activeRun } from '../../../shared/afk/active-run.ts';
import { field, readRecord } from '../../../shared/files/read-record.ts';
import { writeRefusal } from '../../../shared/files/write-refusal.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import { readMode } from '../../../shared/settings/read-mode.ts';
import { codexRuntime, codexStateRoot } from '../../../shared/store/layout/machine-store.ts';
import { hasActiveRun } from '../../autonomia/afk/afk-places.ts';
import { currentProject } from '../../session/current-project.ts';
import { requireOwners } from '../../session/require-owners.ts';
import { discussion } from '../discussion.ts';
import { diveReport, diveStore, readFindings } from '../research/dive-store.ts';
import { researchFile } from '../research/research-file.ts';
import { checkResearch } from '../research/research-proof.ts';

const { env } = process;

function main(): string {
  const [command, key, ...extra] = process.argv.slice(2);
  const session = env.CODEX_THREAD_ID ?? '';
  const home = env.HOME ?? '';
  const runtime = codexRuntime(env, session);

  if (command === 'dive-report' && key !== undefined && extra.length <= 1) {
    const folder = diveStore(codexRuntime(env, extra[0] ?? session), key);
    const report = diveReport(folder);

    if (projectIdentity(process.cwd(), env).id !== report.project) {
      throw new Error('No matching research report in this project');
    }

    return JSON.stringify(report);
  }

  const receipt = readRecord(join(runtime, 'contextus/active.json'));
  const initial = field(receipt, 'initial');
  const project = currentProject(initial, env);
  const settings = codexStateRoot(env);
  const mode = readMode(settings, session);

  requireOwners(runtime, initial, ['orchestra', 'memento', 'contextus']);

  if (key === undefined || extra.length > 0) {
    throw new Error('The command takes discussion <YYYY-MM/topic>, deep-dive <run id> or '
      + 'dive-report <run id> [<session id>]');
  }

  if (mode.kind !== 'value') {
    throw new Error(`${ mode.path } holds neither on nor off, so whether Orchestra is on in this `
      + 'session cannot be read');
  }

  if (mode.value === 'off') {
    throw new Error('Orchestra is off in this session, and the command needs it on');
  }

  if (command === 'discussion') {
    const isAfk = activeRun(initial, env)
      || hasActiveRun(settings, new Date().toISOString());
    const source = { home, env, session, project: project.primary };

    return JSON.stringify(discussion(source, key, isAfk));
  }

  const directory = diveStore(runtime, key);
  const report = diveReport(directory);

  if (command !== 'deep-dive' || report.state !== 'completed') {
    throw new Error('Finish the registered research run before writing the report');
  }

  checkResearch({ env, initial, session }, readRecord(join(directory, 'state.json')));

  return researchFile(project.primary, field(report, 'plan'), readFindings(directory));
}

try {
  process.stdout.write(`${ main() }\n`);
} catch (error) {
  process.stderr.write(`Contextus failed. ${ writeRefusal(error, env) }\n`);
  process.exitCode = 2;
}
