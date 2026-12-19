import { join } from 'node:path';
import { ordoDirectory } from '../store/layout/machine-store.ts';

// The version stamp install writes last, as an absolute path under home.
export function getStampPath(home: string): string {
  return join(ordoDirectory(home), 'version');
}
