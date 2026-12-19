import { existsSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { getFirstLine } from '../../shared/get-first-line.ts';
import { getHooksPath, portableDirectory } from '../../shared/hooks-path/get-hooks-path.ts';
import { readGlobalHooksPath } from '../../shared/hooks-path/read-global-hooks-path.ts';
import { readPlugin } from '../../shared/ordo/read-plugin.ts';
import { getConflicts } from './get-conflicts.ts';
import { writeGlobalHooksPath } from './hooks-path/write-global-hooks-path.ts';
import { writeHooks } from './write-hooks.ts';
import { writeRules } from './write-rules.ts';
import { writeStamp } from './write-stamp.ts';

const UNDO = [
  'To undo:',
  '  git config --global --unset core.hooksPath',
  '  remove ~/.claude/yapus/ordo/',
  '  remove ~/.claude/rules/yapus/ordo/',
];

function main(): void {
  const [root, mode, ...extra] = process.argv.slice(2);
  const home = process.env.HOME;

  const hasHome = home !== undefined && home !== '';
  const isMode = mode === 'machine' || mode === 'upgrade';

  if (root === undefined || !isMode || extra.length > 0 || !hasHome) {
    stop(2, ['usage: ordo/machine <plugin root> machine|upgrade, with HOME set']);
  }

  try {
    const hooksPath = readGlobalHooksPath();
    const conflicts = getConflicts(mode, { home, env: process.env, globalHooksPath: hooksPath });

    if (conflicts.length > 0) {
      stop(2, [`yapus ordo ${ mode }: refused, nothing written`, ...conflicts]);
    }

    const plugin = readPlugin(root);
    const portable = join(portableDirectory(home), 'version');
    const hasSharedHooks = existsSync(portable);
    const sharedVersion = hasSharedHooks ? readFileSync(portable, 'utf8').trim() : undefined;

    if (sharedVersion !== undefined && isNewer(sharedVersion, plugin.version)) {
      stop(2, [
        `yapus ordo ${ mode }: refused, nothing written`,
        `${ portable } is at ${ sharedVersion }, newer than this plugin's ${ plugin.version }; `
        + 'update the ordo plugin first',
      ]);
    }

    const hooks = writeHooks(home, root);
    const rules = writeRules(home, plugin);

    if (hooksPath === undefined) {
      writeGlobalHooksPath(getHooksPath(home));
    }

    if (hasSharedHooks) {
      writeFileSync(portable, plugin.version);
    }

    const written = [...rules, ...hooks, writeStamp(home, plugin.version)];
    const undo = hasSharedHooks
      ? ['Keep shared hooks. Remove only ~/.claude/rules/yapus/ordo/ and the Claude stamp.']
      : UNDO;

    stop(0, [`yapus ordo ${ mode }: wrote`, ...written, ...undo]);
  } catch (error) {
    stop(2, [`yapus ordo ${ mode }: crashed: ${ getFirstLine(error) }`]);
  }
}

// Whether the version a stamp holds is later than own, part by part as numbers.
function isNewer(stamped: string, own: string): boolean {
  const parts = stamped.split('.').map((part) => Number(part));
  const ownParts = own.split('.').map((part) => Number(part));
  const first = parts.findIndex((part, index) => part !== ownParts[index]);

  return first !== -1 && (parts[first] ?? 0) > (ownParts[first] ?? 0);
}

// writeSync, because process.exit can drop a pending write to a pipe.
function stop(status: 0 | 2, lines: readonly string[]): never {
  writeSync(status === 0 ? process.stdout.fd : process.stderr.fd, `${ lines.join('\n') }\n`);
  process.exit(status);
}

main();
