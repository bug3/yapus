import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { excerpt } from '../../../shared/handoff/search-sessions.ts';
import { isRecord } from '../../../shared/is-record.ts';
import { isSafeId } from '../../../shared/is-safe-id.ts';
import { CLAUDE_HISTORY_FOLDER } from '../../../shared/store/layout/harness-homes.ts';

interface Legacy {
  readonly session: string;
  readonly time: string;
  readonly preview: string;
}

export function claudeHistory(
  config: string,
  project: string,
  session?: string,
): Legacy[] {
  const projects = join(config, CLAUDE_HISTORY_FOLDER);

  if (!existsSync(projects) || realpathSync(projects) !== projects) {
    return [];
  }

  const slug = project.replaceAll(/[^a-z0-9]/gi, '-');
  const directories = readdirSync(projects, { withFileTypes: true }).filter(({ name }) =>
    name === slug || (slug.length >= 200 && name.startsWith(slug.slice(0, 200))));

  return directories.filter((dir) => dir.isDirectory()).flatMap(({ name }) => {
    const directory = join(projects, name);
    const files = readdirSync(directory).filter((file) => file.endsWith('.jsonl')
      && (session === undefined || file === `${ session }.jsonl`));

    return files.flatMap((file) => {
      const path = join(directory, file);
      const id = file.slice(0, -6);

      if (!isSafeId(id) || !lstatSync(path).isFile() || realpathSync(path) !== path) {
        return [];
      }

      const lines = readFileSync(path, 'utf8').split('\n');
      const first = lines.map((line) => readLine(line, id, project))
        .find((row) => row !== undefined);

      return first === undefined ? [] : [first];
    });
  }).sort((left, right) => right.time.localeCompare(left.time));
}

function readLine(line: string, id: string, project: string): Legacy | undefined {
  let row: unknown;

  try {
    row = JSON.parse(line);
  } catch {
    return undefined;
  }

  if (!isRecord(row) || row.sessionId !== id || row.cwd !== project || row.type !== 'user'
    || row.isMeta === true || row.isSidechain === true || row.toolUseResult !== undefined
    || typeof row.timestamp !== 'string' || !Number.isFinite(Date.parse(row.timestamp))
    || !isRecord(row.message) || row.message.role !== 'user'
    || typeof row.message.content !== 'string' || /^\s*</.test(row.message.content)) {
    return undefined;
  }

  return { session: id, time: row.timestamp, preview: excerpt(row.message.content) };
}
