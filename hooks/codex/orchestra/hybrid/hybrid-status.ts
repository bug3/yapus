import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Fields } from '../../../shared/files/read-record.ts';
import { getFirstLine } from '../../../shared/get-first-line.ts';
import { tryReadHybrid } from '../../../shared/settings/hybrid/read-hybrid.ts';
import { isHybridOn } from '../../../shared/settings/hybrid/is-hybrid-on.ts';
import { readLimit } from '../../../shared/settings/read-limit.ts';
import { codexStateRoot } from '../../../shared/store/layout/machine-store.ts';
import { allowsClaude } from '../../autonomia/afk/read-session-run.ts';
import { agentReport } from '../commands/agent-report.ts';
import { splitByCharge } from '../jobs/ledger.ts';
import { checkSubscription } from './ask-claude.ts';
import { NOTICE, RULES } from './hybrid-rules.ts';

export async function hybridStatus(
  directory: string, session: string, env: NodeJS.ProcessEnv,
): Promise<Fields> {
  const root = codexStateRoot(env);
  const actual = tryReadHybrid(root, session);
  const report = { actual, notice: NOTICE, uses: agentReport(directory).hybridUses };

  if (!isHybridOn(root, session)) {
    return { ...report, ready: false, reason: 'Both Orchestra and hybrid must be on' };
  }

  if (!allowsClaude(root, session)) {
    return { ...report, ready: false, reason: 'AFK does not allow a Claude session' };
  }

  const limit = readLimit(root, session);

  if (limit.kind !== 'value' || splitByCharge(directory).charged.length >= limit.value) {
    return { ...report, ready: false, reason: 'Check the Orchestra launch limit' };
  }

  const cwd = mkdtempSync(join(directory, 'check-'));

  try {
    await checkSubscription({ cwd, env, signal: new AbortController().signal });

    return { ...report, ready: true, rules: RULES };
  } catch (error) {
    return { ...report, ready: false, reason: getFirstLine(error) };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
