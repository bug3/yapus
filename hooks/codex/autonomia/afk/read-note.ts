import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const NOTE = join(import.meta.dirname, 'codex-note.md');

// The same exceptions accompany both pointers to Claude Code's saved run text.
export function readNote(): string {
  return readFileSync(NOTE, 'utf8');
}
