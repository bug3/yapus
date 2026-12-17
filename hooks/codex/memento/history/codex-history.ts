import { existsSync, realpathSync } from 'node:fs';
import { field, type Fields } from '../../../shared/files/read-record.ts';
import { excerpt } from '../../../shared/handoff/search-sessions.ts';
import { isRecord } from '../../../shared/is-record.ts';
import type { Server } from '../../transport/open-server.ts';

const KINDS = ['cli', 'exec', 'vscode', 'appServer'] as const;

interface Thread {
  readonly session: string;
  readonly preview: string;
  readonly updated: number;
}

async function pages(server: Server, method: string, args: Fields): Promise<Fields[]> {
  const rows: Fields[] = [];
  const cursors = new Set<string>();
  let cursor: string | undefined;

  do {
    const page = await server.call(method, { ...args, cursor, limit: 50 });

    if (!Array.isArray(page.data) || !page.data.every(isRecord)) {
      throw new Error('Invalid Codex history response');
    }

    rows.push(...page.data);

    if (page.nextCursor === null || page.nextCursor === undefined) {
      return rows;
    }

    cursor = field(page, 'nextCursor');

    if (cursors.has(cursor) || cursors.size >= 100) {
      throw new Error('History is incomplete. Select a source by id');
    }

    cursors.add(cursor);
  } while (cursor !== '');

  return rows;
}

export async function codexHistory(
  server: Server,
  project: string,
  session?: string,
): Promise<Thread[]> {
  const rows = await pages(server, 'thread/list', {
    cwd: project, sourceKinds: KINDS,
    ...session === undefined ? {} : { includedThreadIds: [session] },
  });

  return rows.filter((row) => typeof row.cwd === 'string' && existsSync(row.cwd)
    && realpathSync(row.cwd) === project && KINDS.some((kind) => kind === row.source)
    && row.forkedFromId === null && row.parentThreadId === null
    && (session === undefined || row.id === session))
    .map((row) => ({
      session: field(row, 'id'), preview: excerpt(String(row.preview)),
      updated: Number(row.updatedAt),
    }));
}

export async function selectedTurns(
  server: Server,
  project: string,
  session: string,
): Promise<Fields[]> {
  const candidates = await codexHistory(server, project, session);

  if (candidates.length !== 1) {
    return [];
  }

  const { thread } = await server.call('thread/read', { threadId: session, includeTurns: false });

  if (!isRecord(thread) || typeof thread.cwd !== 'string' || !existsSync(thread.cwd)
    || realpathSync(thread.cwd) !== project || thread.id !== session
    || thread.forkedFromId !== null || thread.parentThreadId !== null) {
    return [];
  }

  const turns = await pages(server, 'thread/turns/list', {
    threadId: session, itemsView: 'full', sortDirection: 'desc',
  });

  return turns.slice(0, 3).map((turn) => {
    const items: Fields[] = Array.isArray(turn.items) ? turn.items.filter(isRecord) : [];
    const commands = items.filter((item) => item.type === 'commandExecution')
      .map((item) => ({ command: excerpt(String(item.command)), exit: item.exitCode }));
    const files = items.filter((item) => item.type === 'fileChange')
      .flatMap((item) => Array.isArray(item.changes) ? item.changes.filter(isRecord) : [])
      .map((change) => excerpt(String(change.path)));

    return { id: turn.id, status: turn.status, commands, files };
  });
}
