import { lstatSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Plugin } from '../../shared/ordo/read-plugin.ts';

// Writes the rule files into the rules directory and removes every other
// regular .md file of the directory, so the rule of a dropped standard
// leaves; returns the paths.
export function writeRules(rulesDirectory: string, plugin: Plugin): string[] {
  const current = new Set(plugin.rules.map(({ fileName }) => fileName));

  mkdirSync(rulesDirectory, { recursive: true });

  readdirSync(rulesDirectory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md') && !current.has(entry.name))
    .forEach((entry) => {
      rmSync(join(rulesDirectory, entry.name));
    });

  return plugin.rules.map(({ fileName, text }) => {
    const path = join(rulesDirectory, fileName);

    writeFileSync(path, text);

    return path;
  });
}

// The paths through which writeRules would write outside a folder of ordo's
// own: the rules directory or one of its two parents below the configuration
// directory when it is a link, and a rule file it would overwrite when that
// is a link or a file with another hard link.
export function getLinkedPaths(rulesDirectory: string, plugin: Plugin): string[] {
  const folders = [dirname(dirname(rulesDirectory)), dirname(rulesDirectory), rulesDirectory];
  const files = plugin.rules.map(({ fileName }) => join(rulesDirectory, fileName));

  return [
    ...folders.filter((path) =>
      lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() === true),
    ...files.filter((path) => {
      const stats = lstatSync(path, { throwIfNoEntry: false });

      return stats !== undefined && (stats.isSymbolicLink() || stats.isFile() && stats.nlink > 1);
    }),
  ];
}
