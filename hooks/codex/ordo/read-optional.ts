import { existsSync, readFileSync } from 'node:fs';
import { getFirstLine } from '../../shared/get-first-line.ts';

// The text of an optional file, undefined when it is absent, an error that
// names the file when it cannot be read.
export function readOptional(path: string): string | Error | undefined {
  if (!existsSync(path)) {
    return undefined;
  }

  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    return new Error(`Ordo could not read ${ path }: ${ getFirstLine(error) }`);
  }
}
