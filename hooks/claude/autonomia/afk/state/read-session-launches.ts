import { readFileSync } from 'node:fs';
import { getAgentsPath, type LaunchRow } from '../../../orchestra/record-agent-row.ts';
import { readRows } from '../../../orchestra/report/read-rows.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';

// A launch orchestra's gate let through: its time, the agent type, the id
// tokens its description names after the depth in brackets, as written, such
// as SP2 and S3 of "[deep] SP2 S3 ...", and whether a subagent launched it.
export interface SessionLaunch {
  readonly time: string;
  readonly agentType: string;
  readonly tags: readonly string[];
  readonly isNested: boolean;
}

export type SessionLaunches =
  | { readonly kind: 'read'; readonly launches: readonly SessionLaunch[] }
  | { readonly kind: 'unread'; readonly cause: string };

// The depth in brackets a launch description opens with.
const BRACKET = /^\s*\[[^\]]*\]/u;
// An id token, letters then digits, with the punctuation a sentence may put
// after it left out.
const ID_TOKEN = /^(?<id>\p{L}+\d+)[,.:;]?$/u;

// The session's allowed launches in the agent record, in the record's order;
// none when the record does not exist yet, since then no launch was judged.
// Only reads: a damaged line is left out, and a record that cannot be read
// gives the first line of its error.
export function readSessionLaunches(dataDir: string, sessionId: string): SessionLaunches {
  let text: string;

  try {
    text = readFileSync(getAgentsPath(dataDir), 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return { kind: 'read', launches: [] };
    }

    return { kind: 'unread', cause: getFirstLine(error) };
  }

  const launches = readRows(text).rows
    .filter((row): row is LaunchRow =>
      row.hook === 'launch' && row.allowed && row.sessionId === sessionId)
    .map((row) => ({
      time: row.time,
      agentType: row.subject,
      tags: getTags(row.description),
      isNested: row.callerId !== undefined,
    }));

  return { kind: 'read', launches };
}

// The id tokens that follow the bracket, up to the first other word; none for
// a description that does not open with a bracket.
function getTags(description: string): readonly string[] {
  const bracket = BRACKET.exec(description);

  if (bracket === null) {
    return [];
  }

  const words = description.slice(bracket[0].length).trim().split(/\s+/u);
  const end = words.findIndex((word) => !ID_TOKEN.test(word));

  return words
    .slice(0, end === -1 ? words.length : end)
    .map((word) => ID_TOKEN.exec(word)?.groups?.id ?? word);
}
