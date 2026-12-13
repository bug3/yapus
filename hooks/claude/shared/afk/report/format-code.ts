// The line terminators formatCode turns into a space.
export const LINE_BREAK = /[\n\v\f\r\u0085\u2028\u2029]/u;

const BACKTICK_RUNS = /`+/gu;
// Every run of white space, line terminators of every kind included: \s
// covers \r, U+2028 and U+2029, and U+0085 is added.
const WHITE_SPACE = /[\s\u0085]+/gu;
// A run of white space that holds a line terminator: line feed, vertical tab,
// form feed, carriage return, U+0085, U+2028 or U+2029, the mandatory breaks
// of Unicode's line breaking.
const LINE_BREAK_RUNS = /[^\S\n\v\f\r\u0085\u2028\u2029]*[\n\v\f\r\u0085\u2028\u2029][\s\u0085]*/gu;
// The line endings markdown and a terminal both break a line at.
const LINE_ENDINGS = /\r\n|\r|\n/u;
const MIN_FENCE = 3;

// A text as a markdown code span on one line, its delimiter a run of
// backticks longer than any inside it. Only a run of white space that holds a
// line terminator becomes one space, so a path, a ref or a command keeps
// every other character as git or the run's files give it.
export function formatCode(text: string): string {
  const line = text.replace(LINE_BREAK_RUNS, ' ');
  const ticks = '`'.repeat(getLongestRun(line) + 1);
  const pad = line.startsWith('`') || line.endsWith('`') ? ' ' : '';

  return `${ ticks }${ pad }${ line }${ pad }${ ticks }`;
}

// A text as a fenced code block, its fence longer than any backtick run inside
// it, each line but an empty one led by the indent so the block stays inside
// a list item.
export function formatCodeBlock(text: string, indent: string): string[] {
  const fence = '`'.repeat(Math.max(MIN_FENCE, getLongestRun(text) + 1));

  return [fence, ...text.split(LINE_ENDINGS), fence]
    .map((line) => (line === '' ? '' : `${ indent }${ line }`));
}

// A text the model or a file supplies as one line, each run of white space
// read as one space, so the text stays after the fixed prefix of its line and
// no markdown marker inside it can start a line of its own.
export function toOneLine(text: string): string {
  return text.replace(WHITE_SPACE, ' ').trim();
}

function getLongestRun(text: string): number {
  return Math.max(0, ...(text.match(BACKTICK_RUNS) ?? []).map((run) => run.length));
}
