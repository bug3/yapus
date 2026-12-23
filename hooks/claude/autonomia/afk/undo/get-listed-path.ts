import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';

// The path of the entry that stands at `path`, relative to top as the result
// is, by the names the directories list: a volume that ignores letter case
// finds an entry under another name than its own, by which alone git knows it.
// Throws when nothing stands there. No directory of the path may be a link.
export function getListedPath(top: string, path: string): string {
  const full = join(top, path);
  const realTop = realpathSync.native(top);

  if (!lstatSync(full).isSymbolicLink()) {
    return relative(realTop, realpathSync.native(full));
  }

  // The real path of a link is its target's, so its name is looked up.
  const directory = realpathSync.native(dirname(full));
  const names = readdirSync(directory);
  const wanted = basename(path).normalize();
  const name = names.find((entry) => entry.normalize() === wanted)
    ?? names.find((entry) => entry.normalize().toLowerCase() === wanted.toLowerCase());

  return join(relative(realTop, directory), name ?? wanted);
}
