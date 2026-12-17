import { join } from 'node:path';

// The directory of a memory's rules, how to act in a named situation.
export const RULES = 'rules';

// The directories of a project's memory, one level deep: open items, its
// rules, and the rest.
export const DIRECTORIES = ['work', RULES, 'reference'] as const;

export type Directory = typeof DIRECTORIES[number];

// The directory of a project's memory, under the directory the session was
// opened in and beside the plans and the sessions.
export function getMemoryDirectory(projectRoot: string): string {
  return join(projectRoot, '.yapus', 'memory');
}
