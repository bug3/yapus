import { readFileSync } from 'node:fs';
import { isRecord } from '../../../../shared/is-record.ts';
import { readTranscriptLines } from '../../../shared/transcript/read-transcript-lines.ts';

// The origin Claude Code gives a message that SendMessage brought to a
// subagent; a hook's feedback and a tool's result have none.
const SENT = 'coordinator';

// Whether the main agent sent the subagent a message after the ISO time. A
// transcript that is missing or cannot be read holds none.
export function hasFollowUp(transcriptPath: string | undefined, endedAt: string): boolean {
  if (transcriptPath === undefined) {
    return false;
  }

  try {
    return readTranscriptLines(readFileSync(transcriptPath, 'utf8')).some((line) =>
      isRecord(line.origin) && line.origin.kind === SENT
      && typeof line.timestamp === 'string' && Date.parse(line.timestamp) > Date.parse(endedAt));
  } catch {
    return false;
  }
}
