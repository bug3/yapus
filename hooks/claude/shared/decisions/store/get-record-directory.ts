import { isAbsolute, join } from 'node:path';
import { getConfigDirectory } from '../../../../shared/state/get-config-directory.ts';

// Why getRecordDirectory gives none, as each caller's failure names it.
export const NO_CONFIG_DIRECTORY = 'the configuration directory, CLAUDE_CONFIG_DIR or else '
  + '.claude under HOME, is not set or not an absolute path';

// The person's decision record, one for every project, under Claude Code's
// configuration directory: <config>/.yapus/decisions, or undefined when the
// environment names neither CLAUDE_CONFIG_DIR nor HOME, or names a relative
// one, which each program would resolve against its own working directory and
// the person's command refuses. Only a hook calls it and passes the directory
// on, so a program the main agent runs never takes the record's place from its
// own environment.
export function getRecordDirectory(env: NodeJS.ProcessEnv): string | undefined {
  const configDirectory = getConfigDirectory(env);

  return configDirectory === undefined || !isAbsolute(configDirectory)
    ? undefined
    : join(configDirectory, '.yapus', 'decisions');
}
