import { join } from 'node:path';

// The folder Claude Code keeps under the home directory when
// CLAUDE_CONFIG_DIR names no other.
export const CLAUDE_FOLDER = '.claude';

// The folder Codex keeps under the home directory when CODEX_HOME names no
// other.
export const CODEX_FOLDER = '.codex';

// The folder of Claude Code's configuration that holds the sessions of every
// project.
export const CLAUDE_HISTORY_FOLDER = 'projects';

// The home of each harness.
export interface HarnessHomes {
  readonly claude: string;
  readonly codex: string;
}

// CLAUDE_CONFIG_DIR, else .claude under `home`, and CODEX_HOME, else .codex
// under `home`, where `home` is HOME, else the empty string, unless the
// caller gives it. A variable that is set counts even when it is empty.
export function harnessHomes(env: NodeJS.ProcessEnv, home = env.HOME ?? ''): HarnessHomes {
  return {
    claude: env.CLAUDE_CONFIG_DIR ?? join(home, CLAUDE_FOLDER),
    codex: env.CODEX_HOME ?? join(home, CODEX_FOLDER),
  };
}
