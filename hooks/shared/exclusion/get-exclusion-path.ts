import { join } from 'node:path';
import { ordoDirectory } from '../store/layout/machine-store.ts';

export function getExclusionPath(home: string): string {
  return join(ordoDirectory(home), 'excluded.json');
}
