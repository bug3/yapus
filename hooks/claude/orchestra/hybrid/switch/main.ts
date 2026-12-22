import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { getTarget } from '../../../../shared/settings/get-target.ts';
import { parseChange } from '../../../../shared/settings/parse-change.ts';
import { HYBRID } from '../../../../shared/settings/hybrid/read-hybrid.ts';
import { resolveStateDirectory } from '../../../../shared/state/resolve-state-directory.ts';
import { applyHybrid } from './apply-hybrid.ts';

const PROGRAM = 'orchestra hybrid switch';
const USAGE = `usage: ${ PROGRAM } <dataDir> <sessionId> [on|off [--global]]; give a data dir, `
  + 'an id of letters, digits and hyphens, and no change or one of on or off';

async function main(): Promise<void> {
  const [pluginDataDir, sessionId, ...args] = process.argv.slice(2);
  const { env } = process;
  const state = resolveStateDirectory(pluginDataDir, env);
  const target = getTarget(state.kind === 'resolved' ? state.path : undefined, sessionId);
  const change = parseChange(args, HYBRID.parse);

  if (target === undefined || (args.length > 0 && change === undefined)) {
    fail(state.kind === 'invalid' ? state.detail : USAGE);

    return;
  }

  const applied = await applyHybrid(target, change, env);

  if (applied.kind === 'failure') {
    fail(applied.detail);

    return;
  }

  process.stdout.write(applied.text);
}

function fail(detail: string): void {
  process.stderr.write(`${ formatMessage(PROGRAM, detail) }\n`);
  process.exitCode = 2;
}

try {
  await main();
} catch (error) {
  fail(`crashed: ${ getFirstLine(error) }; fix the program`);
}
