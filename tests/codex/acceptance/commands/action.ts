import { join } from 'node:path';
import { plugin } from '../../../../hooks/codex/package/resolve-plugins.ts';
import type { Lab } from '../../fixtures/make-lab.ts';

export function action(
  lab: Lab, name: string, args: string,
): { readonly name: string; readonly args: { readonly cmd: string } } {
  const base = join(lab.codex, 'plugins/cache/yapus', name, plugin(name).version);
  const command = join(base, 'hooks/codex', name, 'commands/main.ts');

  return { name: 'exec_command', args: { cmd: `node "${ command }" ${ args }` } };
}
