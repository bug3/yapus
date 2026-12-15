import { basename } from 'node:path';

// The name the deep-dive workflow gives its research file, as the research
// gate fixes it (hooks/claude/orchestra/gates/research/get-verdict.ts): the
// digest is 8 lowercase hex digits.
const RESEARCH_FILE = /^research_[0-9a-f]{8}\.md$/u;

export function isResearchFile(filePath: string): boolean {
  return RESEARCH_FILE.test(basename(filePath));
}
