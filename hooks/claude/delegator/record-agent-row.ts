import { appendFileSync, existsSync, linkSync, mkdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

// What every row of the record carries: the time, the session and the
// agent type it is about.
interface Base {
  readonly time: string;
  readonly sessionId: string;
  readonly subject: string;
}

// A hook's verdict on a launch or on a return.
interface Decision extends Base {
  readonly allowed: boolean;
  readonly reason: string;
}

// The launch verdict with the description and the keys the payload carries:
// the call id (joins the subagent's meta file), the prompt id (groups the
// launches of one prompt), the model override, the effort level and the
// calling subagent's id for a nested launch. A key the payload lacks is
// undefined and left out of the line.
export interface LaunchRow extends Decision {
  readonly hook: 'launch';
  readonly description: string;
  readonly toolUseId: string | undefined;
  readonly promptId: string | undefined;
  readonly model: string | undefined;
  readonly effort: string | undefined;
  readonly callerId: string | undefined;
}

// The return verdict with the subagent's id (joins its transcript and meta
// file), the first word of the return (the status the contract asks for),
// the first word of the next line (the verdict a judge puts there) and the
// return's length in characters. The totals are the subagent transcript's,
// undefined when the payload names no transcript or the file cannot be read.
export interface ReturnRow extends Decision {
  readonly hook: 'return';
  readonly agentId: string | undefined;
  readonly status: string;
  readonly verdict: string | undefined;
  readonly length: number;
  readonly turns: number | undefined;
  readonly toolUses: number | undefined;
  readonly tokens: number | undefined;
  readonly durationMs: number | undefined;
  readonly model: string | undefined;
}

// What the Agent tool reported when a launch ended: the keys that join the
// launch row and the subagent's files, and the totals a completed launch
// carries (a background launch is reported at once, without them, with the
// path of the output file the Agent tool names for it).
export interface EndRow extends Base {
  readonly hook: 'end';
  readonly promptId: string | undefined;
  readonly toolUseId: string | undefined;
  readonly agentId: string;
  readonly status: string;
  readonly model: string | undefined;
  readonly outputFile: string | undefined;
  readonly durationMs: number | undefined;
  readonly tokens: number | undefined;
  readonly toolUses: number | undefined;
  readonly word: string | undefined;
  readonly length: number | undefined;
  readonly capped: boolean;
}

// A SendMessage that resumed a subagent that had stopped: the resumed
// subagent's id (joins the end and return rows) and the call id. It names no
// agent type, so it has no subject: the report joins it to its launch
// through the agent id.
export interface ResumeRow {
  readonly time: string;
  readonly hook: 'resume';
  readonly sessionId: string;
  readonly agentId: string;
  readonly toolUseId: string;
}

export type Row = LaunchRow | ReturnRow | EndRow | ResumeRow;

export const AGENTS_FILE = 'agents.jsonl';

// The record's name before it was renamed to AGENTS_FILE.
export const OLD_AGENTS_FILE = 'decisions.jsonl';

// What a link fails with when another hook's move came first: the old file
// gone, or the new one already there.
const OVERTAKEN: readonly string[] = ['ENOENT', 'EEXIST'];

// Appends the row as one JSON line to the agent record, the record the
// plugin's numbers are tuned from, creating the directory. Throws when the
// record cannot be moved or written.
export function recordAgentRow(dataDir: string, row: Row): void {
  mkdirSync(dataDir, { recursive: true });
  appendFileSync(getAgentsPath(dataDir), `${ JSON.stringify(row) }\n`);
}

// The path of the agent record, <dataDir>/AGENTS_FILE. A data directory that
// holds the record under OLD_AGENTS_FILE alone has it moved first, so the
// rows written before the upgrade stay in the record; with both files present
// neither moves. Throws when the move fails.
export function getAgentsPath(dataDir: string): string {
  const path = join(dataDir, AGENTS_FILE);
  const oldPath = join(dataDir, OLD_AGENTS_FILE);

  if (existsSync(oldPath) && !existsSync(path)) {
    moveOldRecord(oldPath, path);
  }

  return path;
}

// A link and an unlink, not a rename: a rename replaces a target that exists,
// and the hooks of launches made at once can reach the move together, while
// a session on an older version writes the old file again, so a rename could
// replace the record another hook has just moved. The hook whose link is
// overtaken leaves both files as they are.
function moveOldRecord(oldPath: string, path: string): void {
  try {
    linkSync(oldPath, path);
  } catch (error) {
    if (error instanceof Error && 'code' in error && OVERTAKEN.includes(String(error.code))) {
      return;
    }

    throw error;
  }

  unlinkSync(oldPath);
}
