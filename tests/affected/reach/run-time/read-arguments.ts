const OPENERS = '([{';
const CLOSERS = ')]}';
const QUOTES = '\'"`';
// A call or a definition that runs longer is read as not ending.
const MAX_LENGTH = 20000;
const REGEXP_SPECIALS = /[.*+?^${}()|[\]\\/]/gu;

// The arguments of the call whose '(' is at open, split at its top-level
// commas and trimmed; undefined when the call does not close. A string or
// template is skipped whole, so a bracket or comma inside one does not
// count. Pure.
export function readArguments(code: string, open: number): string[] | undefined {
  const cuts = scan(code, open, (char, depth) => {
    if (char === ',' && depth === 1) {
      return 'cut';
    }

    return CLOSERS.includes(char) && depth === 0 ? 'end' : 'go';
  });

  if (cuts === undefined) {
    return undefined;
  }

  const bounds = [open, ...cuts];

  return bounds.slice(1).map((end, index) => code.slice((bounds[index] ?? open) + 1, end).trim())
    .filter((arg) => arg !== '');
}

// The expression a const, let or var of name in code holds, on one line or
// several, up to the ';' or the line end that closes it; undefined when the
// code defines no such name. Pure.
export function readDefinition(code: string, name: string): string | undefined {
  const definition = new RegExp(
    String.raw`(?:const|let|var)\s+${ name.replace(REGEXP_SPECIALS, String.raw`\$&`) }`
      + String.raw`\s*(?::[^=;\n]+)?=\s*`,
    'u',
  ).exec(code);

  if (definition === null) {
    return undefined;
  }

  const start = definition.index + definition[0].length;
  const cuts = scan(code, start, (char, depth) =>
    depth === 0 && (char === ';' || char === '\n') ? 'end' : 'go');
  const end = cuts?.at(-1) ?? code.length;

  return code.slice(start, end).trim();
}

// The indexes of the cuts and of the end the judge finds from start, skipping
// strings and templates and counting the depth of brackets: the depth before
// a closing bracket's own, so a ')' that closes the call is judged at depth 0.
// Undefined when no end comes within the limit.
function scan(
  code: string,
  start: number,
  judge: (char: string, depth: number) => 'cut' | 'end' | 'go',
): number[] | undefined {
  const cuts: number[] = [];
  let depth = 0;
  let quote = '';

  for (let index = start; index < code.length && index - start < MAX_LENGTH; index += 1) {
    const char = code.charAt(index);

    if (quote !== '') {
      index += char === '\\' ? 1 : 0;
      quote = char === quote ? '' : quote;
      continue;
    }

    depth -= CLOSERS.includes(char) ? 1 : 0;

    const verdict = judge(char, depth);

    if (verdict === 'end') {
      return [...cuts, index];
    }

    if (verdict === 'cut') {
      cuts.push(index);
    }

    quote = QUOTES.includes(char) ? char : '';
    depth += OPENERS.includes(char) ? 1 : 0;
  }

  return undefined;
}
