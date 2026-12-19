import { readdirSync } from 'node:fs';
import { join } from 'node:path';

// An entry of the directory that holds a state directory's session files:
// its name, the part of the name before its first underscore, which is the
// session id since an id holds none, and its path.
export interface SessionRecord {
  readonly name: string;
  readonly id: string;
  readonly path: string;
}

// The directory that holds the session files of the state directory:
// <dataDir>/sessions.
export function getSessionsDirectory(dataDir: string): string {
  return join(dataDir, 'sessions');
}

// Every entry of the state directory's sessions directory, in the order the
// directory gives them. Each caller keeps its own filter, order and handling
// of a directory that is missing or cannot be read, which throws here.
export function listSessionRecords(dataDir: string): SessionRecord[] {
  const directory = getSessionsDirectory(dataDir);

  return readdirSync(directory).map((name) => ({
    name,
    id: name.split('_')[0] ?? '',
    path: join(directory, name),
  }));
}
