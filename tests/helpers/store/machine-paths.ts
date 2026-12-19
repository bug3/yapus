import { createHash } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

// Where today's layout keeps a machine's records, spelled here apart from the
// code that writes them, so a test that expects one of these paths fails when
// that code changes its spelling.
export interface MachinePaths {
  // The state directory one origin's plugins share under a Claude configuration.
  readonly claudeState: string;
}

interface Machine {
  readonly home: string;
  readonly configDirectory: string;
  readonly origin: string;
}

// The profile is default for <home>/.claude, else the sha256 of the
// configuration directory's real path.
export function machinePaths(machine: Machine): MachinePaths {
  const { home, configDirectory, origin } = machine;
  const realPath = (path: string): string => (existsSync(path) ? realpathSync(path) : path);
  const config = realPath(configDirectory);
  const profile = config === realPath(join(home, '.claude'))
    ? 'default'
    : createHash('sha256').update(config).digest('hex');

  return {
    claudeState: join(home, '.yapus', 'user-data', 'state', 'claude', profile, origin),
  };
}
