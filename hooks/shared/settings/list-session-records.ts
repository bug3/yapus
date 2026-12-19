import { readdirSync } from 'node:fs';
import { join } from 'node:path';

// A file of a state directory's session folders: its name, the session id
// and the plugin of the folders it lies in, and its path.
export interface SessionRecord {
  readonly name: string;
  readonly id: string;
  readonly plugin: string;
  readonly path: string;
}

// The directory that holds the session folders of the state directory:
// <dataDir>/sessions.
export function getSessionsDirectory(dataDir: string): string {
  return join(dataDir, 'sessions');
}

// Every file at <dataDir>/sessions/<id>/<plugin>/<name>, in the order the
// directories give them; an entry that is no directory where a folder lies
// is skipped. Each caller keeps its own filter, order and handling of a
// sessions directory that is missing or cannot be read, which throws here.
export function listSessionRecords(dataDir: string): SessionRecord[] {
  const directory = getSessionsDirectory(dataDir);

  return listFolders(directory).flatMap((id) => listFolders(join(directory, id))
    .flatMap((plugin) => readdirSync(join(directory, id, plugin)).map((name) => ({
      name,
      id,
      plugin,
      path: join(directory, id, plugin, name),
    }))));
}

function listFolders(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => name);
}
