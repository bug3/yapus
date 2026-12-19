import { join } from 'node:path';
import { ordoDirectory } from '../store/layout/machine-store.ts';

// The folder of git hooks the global core.hooksPath names, shared by both
// harnesses.
export function getHooksPath(home: string): string {
  return join(ordoDirectory(home), 'hooks', 'git');
}
