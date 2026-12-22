import { isAbsolute } from 'node:path';
import { getConfigDirectory } from '../../../../shared/state/get-config-directory.ts';
import {
  decisionsDirectory,
  personRulesDirectory,
} from '../../../../shared/store/layout/machine-store.ts';

// Why getRecordDirectory gives none, as each caller's failure names it. HOME
// is needed with CLAUDE_CONFIG_DIR set too, since the record lies under it.
export const NO_CONFIG_DIRECTORY = 'HOME is not set or not an absolute path, or '
  + 'CLAUDE_CONFIG_DIR is set and not an absolute path';

// The person's decision record, one for every project and for Claude Code
// and Codex: ~/.yapus/user-data/decisions, or undefined when HOME is not an
// absolute path, or CLAUDE_CONFIG_DIR is set and is not one: each program
// would resolve a relative one against its own working directory, and the
// person's command refuses it. Only a hook calls it and passes the directory
// on, so a program the main agent runs never takes the record's place from its
// own environment.
export function getRecordDirectory(env: NodeJS.ProcessEnv): string | undefined {
  const configDirectory = getConfigDirectory(env);
  const home = env.HOME ?? '';

  return configDirectory === undefined || !isAbsolute(configDirectory) || !isAbsolute(home)
    ? undefined
    : decisionsDirectory(home);
}

// The person's rules for every project, ~/.yapus/user-data/rules, or
// undefined where getRecordDirectory gives none.
export function getPersonRules(env: NodeJS.ProcessEnv): string | undefined {
  return getRecordDirectory(env) === undefined ? undefined : personRulesDirectory(env.HOME ?? '');
}
