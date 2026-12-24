import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { readRecord, field } from '../../../../hooks/shared/files/read-record.ts';
import type { Lab } from '../make-lab.ts';

const VERIFIED = ['2.1.348', '2.1.351', '2.1.352', '2.1.356', '2.1.358'] as const;

export type Arm = 'bare' | 'ordo' | 'yapus';

export type Selection = Arm | 'memento' | 'orchestra' | 'contextus' | 'autonomia';

export function installClaude(lab: Lab, source: string, arm: Selection): void {
  const { cwd, env } = lab;
  const options = { cwd, env, timeout: 30000, encoding: 'utf8' } as const;
  const cli = (args: readonly string[]) => execFileSync('claude', args, options);

  const version = cli(['--version']);

  if (!VERIFIED.some((pin) => version.startsWith(`${ pin } `))) {
    throw new Error(`Verify the local Claude transport against ${ VERIFIED.join(' or ') }`);
  }

  if (arm === 'bare') {
    return;
  }

  cli(['plugin', 'marketplace', 'add', source, '--json']);
  cli(['plugin', 'install', `${ arm }@yapus`, '--json']);

  if (arm !== 'ordo' && arm !== 'yapus') {
    return;
  }

  const info = readRecord(join(source, 'plugins/ordo/.claude-plugin/plugin.json'));
  const cache = join(env.CLAUDE_CONFIG_DIR ?? '', 'plugins/cache/yapus/ordo',
    field(info, 'version'));

  execFileSync(process.execPath, [join(cache, 'runtime/ordo/machine/main.ts'), cache, 'machine'],
    options);
}
