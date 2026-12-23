const DEPTH_STEPS: ReadonlyMap<string, number> = new Map([['(', 1], [')', -1]]);

// The calls of `text` that hand an input to a synchronous child of Node's
// own, as "<path>:<line>: <function>". Node's write of it can stall
// (hooks/shared/spawn/spawn-with-input.ts), so such a call goes through
// spawnWithInput or execWithInput. Limit: options built elsewhere and passed
// by name are not seen.
export function getSyncInputs(path: string, text: string): string[] {
  return Array.from(text.matchAll(/\b(spawnSync|execFileSync|execSync)\(/g))
    .filter(({ index, 0: opening }) =>
      /\binput\b *[:,}]/.test(getArguments(text, index + opening.length)))
    .map(({ index, 1: name = '' }) =>
      `${ path }:${ String(text.slice(0, index).split('\n').length) }: ${ name }`);
}

// The text from `start`, right after an opening parenthesis, to the one that
// closes it.
function getArguments(text: string, start: number): string {
  let depth = 1;
  let end = start;

  while (depth > 0 && end < text.length) {
    depth += DEPTH_STEPS.get(text.charAt(end)) ?? 0;
    end += 1;
  }

  return text.slice(start, end);
}
