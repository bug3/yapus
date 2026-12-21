import type { TextFile } from './find-hops.ts';
import { namesRepositoryRoot, WORD } from './find-hops.ts';

const TREE_LISTING = new RegExp(
  String.raw`(?<![${ WORD }])(?:listFiles|listModules|listAllFiles)\(`
    + String.raw`|['"](?:ls-files|ls-tree|cat-file|diff)['"]`,
  'u',
);
// The helper that lists the files git keeps; a test reaches it to list them.
const LISTING_HELPER = 'tests/helpers/list-files.ts';

// Whether files that name the repository's root, one of them or several
// together, list the repository or read its git tree at run time: what such a
// listing reads no text names, so it can read any file.
export function isUnknownReach(files: readonly TextFile[]): boolean {
  return files.some((file) => namesRepositoryRoot(file))
    && files.some((file) => file.path !== LISTING_HELPER && TREE_LISTING.test(file.code));
}
