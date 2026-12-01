import { join } from 'node:path';
import { getConfigDirectory } from '../../memory/auto/get-config-directory.ts';

// The person's record of decisions, under Claude Code's configuration
// directory, or undefined where neither CLAUDE_CONFIG_DIR nor HOME is set.
// Called by hooks alone, which pass it on to the programs the model runs.
export function getRecordDirectory(env: NodeJS.ProcessEnv): string | undefined {
  const configDirectory = getConfigDirectory(env);

  return configDirectory === undefined
    ? undefined
    : join(configDirectory, '.yapus', 'decisions');
}
