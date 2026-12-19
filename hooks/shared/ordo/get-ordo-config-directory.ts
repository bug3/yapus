import { isAbsolute } from 'node:path';
import { getConfigDirectory } from '../state/get-config-directory.ts';

// Claude Code's configuration directory as ordo's install and its check read
// it: found, refused with the line to print, or missing with neither
// CLAUDE_CONFIG_DIR nor HOME set.
export type OrdoConfigDirectory =
  | { readonly kind: 'found'; readonly path: string }
  | { readonly kind: 'refused'; readonly line: string }
  | { readonly kind: 'missing' };

// A relative CLAUDE_CONFIG_DIR is refused, since it would resolve against the
// working directory; label opens the line, such as `yapus ordo upgrade`. Only
// a set CLAUDE_CONFIG_DIR is the configuration directory itself.
export function getOrdoConfigDirectory(
  env: NodeJS.ProcessEnv,
  label: string,
): OrdoConfigDirectory {
  const path = getConfigDirectory(env);

  if (path === undefined) {
    return { kind: 'missing' };
  }

  if (path === env.CLAUDE_CONFIG_DIR && !isAbsolute(path)) {
    return {
      kind: 'refused',
      line: `${ label }: CLAUDE_CONFIG_DIR is ${ path }, not an absolute path; `
        + 'set it to an absolute path, nothing written',
    };
  }

  return { kind: 'found', path };
}
