import { join } from 'node:path';
import { readRecord, field } from '../../../shared/files/read-record.ts';
import { writeRefusal } from '../../../shared/files/write-refusal.ts';
import { readBugHunt } from '../../../shared/settings/read-bug-hunt.ts';
import { tryReadHybrid } from '../../../shared/settings/hybrid/read-hybrid.ts';
import { readLimit } from '../../../shared/settings/read-limit.ts';
import { readMode } from '../../../shared/settings/read-mode.ts';
import { codexRuntime, codexStateRoot } from '../../../shared/store/layout/machine-store.ts';
import { currentProject } from '../../session/current-project.ts';
import { hybridStatus } from '../hybrid/hybrid-status.ts';
import { hybridRules } from '../hybrid/hybrid-rules.ts';
import { finishSlice } from '../plans/finish-slice.ts';
import { readPlan } from '../plans/read-plan.ts';
import { roles } from '../roles/roles.ts';
import { rolePreferences } from '../roles/select-worker.ts';
import { agentReport } from './agent-report.ts';
import { runCheck } from './run-check.ts';
import { consumeRequest } from './setting-request.ts';
import { setOption } from './set-option.ts';

const { env } = process;

async function main(): Promise<string> {
  const [action = 'status', ...args] = process.argv.slice(2);
  const sessionId = env.CODEX_THREAD_ID ?? '';
  const dataDir = codexStateRoot(env);
  const directory = join(codexRuntime(env, sessionId), 'orchestra');
  const active = readRecord(join(directory, 'active.json'));
  const cwd = field(active, 'initial');
  const project = currentProject(cwd, env);

  if (active.format !== 1 || typeof active.turn !== 'string') {
    throw new Error('Check Orchestra hooks and the active project');
  }

  if (action === 'status' && args[0] === 'finish') {
    return finishSlice({ cwd, directory, env }, args.slice(1));
  }

  if (action === 'status' && args[0] === 'run' && args[1] === '--') {
    // Where it is called, since a package's check can differ from the root's of the same name.
    const evidence = runCheck(directory, args.slice(2), { cwd: process.cwd(), env });

    if (evidence.exit !== 0) {
      process.exitCode = 2;
    }

    return JSON.stringify(evidence);
  }

  if (action === 'status' || action === 'agent-report') {
    const report = agentReport(directory);

    return JSON.stringify(action === 'agent-report' ? report : {
      sessionId, roles, preferences: rolePreferences(env),
      mode: readMode(dataDir, sessionId), limit: readLimit(dataDir, sessionId),
      bugHunt: readBugHunt(dataDir, sessionId), hybrid: tryReadHybrid(dataDir, sessionId),
      ...report,
    });
  }

  if (action === 'write-plan') {
    return JSON.stringify(readPlan(project.primary, args[0] ?? ''));
  }

  if (action === 'hybrid') {
    if (args.length > 0) {
      consumeRequest(directory, action, args);
      setOption({ dataDir, sessionId }, action, args);
    }

    return JSON.stringify(await hybridStatus(directory, sessionId, env));
  }

  consumeRequest(directory, action, args);
  const answer = setOption({ dataDir, sessionId }, action, args);
  const [rules] = action === 'switch' ? hybridRules(env, sessionId) : [];

  return rules === undefined ? answer : JSON.stringify({ ...JSON.parse(answer), rules });
}

try {
  process.stdout.write(`${ await main() }\n`);
} catch (error) {
  process.stderr.write(`Orchestra failed. ${ writeRefusal(error, env) }\n`);
  process.exitCode = 2;
}
