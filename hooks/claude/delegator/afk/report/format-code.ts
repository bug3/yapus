const BACKTICK_RUNS = /`+/gu;
const LINE_BREAKS = /\s*\n\s*/gu;
const MIN_FENCE = 3;

// A one-line text as a markdown code span, its line breaks read as spaces and
// its delimiter a run of backticks longer than any inside it.
export function formatCode(text: string): string {
  const line = toOneLine(text);
  const ticks = '`'.repeat(getLongestRun(line) + 1);
  const pad = line.startsWith('`') || line.endsWith('`') ? ' ' : '';

  return `${ ticks }${ pad }${ line }${ pad }${ ticks }`;
}

// A text as a fenced code block, its fence longer than any backtick run inside
// it, each line but an empty one led by the indent so the block stays inside
// a list item.
export function formatCodeBlock(text: string, indent: string): string[] {
  const fence = '`'.repeat(Math.max(MIN_FENCE, getLongestRun(text) + 1));

  return [fence, ...text.split('\n'), fence]
    .map((line) => (line === '' ? '' : `${ indent }${ line }`));
}

// A text written by the model as one line, for a list item.
export function toOneLine(text: string): string {
  return text.replace(LINE_BREAKS, ' ').trim();
}

function getLongestRun(text: string): number {
  return Math.max(0, ...(text.match(BACKTICK_RUNS) ?? []).map((run) => run.length));
}
