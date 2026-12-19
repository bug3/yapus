import { join } from 'node:path';

// Where today's layout keeps a machine's records, spelled here apart from the
// code that writes them, so a test that expects one of these paths fails when
// that code changes its spelling.
export interface MachinePaths {
  // The state directory one origin's plugins share under a Claude configuration.
  readonly claudeState: string;
}

interface Machine {
  readonly configDirectory: string;
  readonly origin: string;
}

export function machinePaths(machine: Machine): MachinePaths {
  return {
    claudeState: join(machine.configDirectory, '.yapus', 'state', machine.origin),
  };
}
