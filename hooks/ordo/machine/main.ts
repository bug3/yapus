import { existsSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { getExclusionPath } from '../../shared/exclusion/get-exclusion-path.ts';
import { getFirstLine } from '../../shared/get-first-line.ts';
import { getHooksPath, portableDirectory } from '../../shared/hooks-path/get-hooks-path.ts';
import { getRulesDirectory } from '../../shared/hooks-path/get-rules-directory.ts';
import { getStampPath } from '../../shared/hooks-path/get-stamp-path.ts';
import { readGlobalHooksPath } from '../../shared/hooks-path/read-global-hooks-path.ts';
import { readPlugin } from '../../shared/ordo/read-plugin.ts';
import { getConfigDirectory } from '../../shared/state/get-config-directory.ts';
import { getConflicts } from './get-conflicts.ts';
import { writeGlobalHooksPath } from './hooks-path/write-global-hooks-path.ts';
import { writeHooks } from './write-hooks.ts';
import { getLinkedPaths, writeRules } from './write-rules.ts';
import { writeStamp } from './write-stamp.ts';

function main(): void {
  const [root, mode, ...extra] = process.argv.slice(2);
  const home = process.env.HOME;
  const configDirectory = getConfigDirectory(process.env);
  // The default home's configuration directory, as Claude Code reads it with
  // CLAUDE_CONFIG_DIR unset.
  const homeConfigDirectory = getConfigDirectory({ HOME: home });

  const hasHome = home !== undefined && home !== '';
  const isMode = mode === 'machine' || mode === 'upgrade';

  if (
    root === undefined || !isMode || extra.length > 0 || !hasHome
    || configDirectory === undefined || homeConfigDirectory === undefined
  ) {
    stop(2, ['usage: ordo/machine <plugin root> machine|upgrade, with HOME set']);
  }

  // Only a set CLAUDE_CONFIG_DIR is the configuration directory itself.
  if (configDirectory === process.env.CLAUDE_CONFIG_DIR && !isAbsolute(configDirectory)) {
    stop(2, [
      `yapus ordo ${ mode }: CLAUDE_CONFIG_DIR is ${ configDirectory }, not an absolute path; `
      + 'set it to an absolute path, nothing written',
    ]);
  }

  try {
    const rulesDirectory = getRulesDirectory(configDirectory);
    const hooksPath = readGlobalHooksPath();
    const conflicts = getConflicts(mode, {
      home,
      rulesDirectories: [rulesDirectory, getRulesDirectory(homeConfigDirectory)],
      env: process.env,
      globalHooksPath: hooksPath,
    });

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

    const linked = getLinkedPaths(rulesDirectory, plugin);

    if (linked.length > 0) {
      stop(2, linked.map((path) => `yapus ordo ${ mode }: ${ path } is a link; `
        + 'ordo writes its standards only into a folder of its own, nothing written'));
    }

    // Read before any write, so conflicting exclusion lists stop with nothing written.
    const exclusionList = getExclusionPath(home);
    const hooks = writeHooks(home, root);
    const rules = writeRules(rulesDirectory, plugin);
    const hooksDirectory = getHooksPath(home);

    if (hooksPath === undefined) {
      writeGlobalHooksPath(hooksDirectory);
    }

    if (hasSharedHooks) {
      writeFileSync(portable, plugin.version);
    }

    const written = [...rules, ...hooks, writeStamp(home, plugin.version)];
    const undo = getUndo({
      rulesDirectory, stamp: getStampPath(home), hooksDirectory, exclusionList, hasSharedHooks,
    });

    stop(0, [`yapus ordo ${ mode }: wrote`, ...written, ...undo]);
  } catch (error) {
    stop(2, [`yapus ordo ${ mode }: crashed: ${ getFirstLine(error) }`]);
  }
}

// The steps that undo the install, naming only ordo's own folders; shared
// hooks stay, since Codex's install uses them, and the exclusion list stays,
// so excluded projects stay excluded. hooksDirectory is the value
// core.hooksPath holds; ordo's hooks are its parent folder.
function getUndo(
  { rulesDirectory, stamp, hooksDirectory, exclusionList, hasSharedHooks }: {
    readonly rulesDirectory: string;
    readonly stamp: string;
    readonly hooksDirectory: string;
    readonly exclusionList: string;
    readonly hasSharedHooks: boolean;
  },
): string[] {
  if (hasSharedHooks) {
    return [
      `Keep the shared hooks in ${ hooksDirectory }. To undo the standards, `
      + `remove ${ rulesDirectory }/, ordo's own folder, and ${ stamp }.`,
    ];
  }

  return [
    'To undo:',
    `  remove ${ rulesDirectory }/, ordo's own folder`,
    `  remove ${ stamp }`,
    `  git config --global --unset core.hooksPath, while it is ${ hooksDirectory }, `
    + `and remove ${ dirname(hooksDirectory) }/, when Codex does not use these hooks; `
    + `the exclusion list ${ exclusionList } stays, so excluded projects stay excluded`,
  ];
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
