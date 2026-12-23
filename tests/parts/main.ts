import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getPart, type Part } from './get-part.ts';
import long from './long-files.json' with { type: 'json' };

const ROOT = join(import.meta.dirname, '..', '..');
const USAGE = 'tests/parts: takes all|live <part>/<count>, such as all 1/10';
// A file whose tests run against the real Codex CLI takes them as `live` from this module.
const LIVE = /import \{[^}]*\blive\b[^}]*\} from '[^']*fixtures\/make-lab\.ts'/;
const SUITES = {
  all: { pattern: 'tests/**/*.test.ts', atOnce: 4 },
  // Six at once starved CI's machine: one test took 45 seconds in place of 24.
  live: { pattern: 'tests/codex/**/*.test.ts', atOnce: 3 },
} as const;

// Prints what node --test takes to run one part, a line each, for CI's jobs: how many files
// run at once, then the files.
function main(): void {
  const [suite, wanted = '', ...extra] = process.argv.slice(2);
  const part = readPart(wanted);

  if ((suite !== 'all' && suite !== 'live') || part === undefined || extra.length > 0) {
    process.stderr.write(`${ USAGE }\n`);
    process.exitCode = 2;

    return;
  }

  const { pattern, atOnce } = SUITES[suite];
  const found = globSync(pattern, { cwd: ROOT });
  const files = suite === 'all' ? found
    : found.filter((file) => LIVE.test(readFileSync(join(ROOT, file), 'utf8')));

  const named = getPart(files, long[suite], { ...part, atOnce });

  // node --test with no file runs its default patterns, which is no part.
  if (named.length === 0) {
    process.stderr.write(`tests/parts: no file is left for ${ suite } ${ wanted }; `
      + 'use fewer parts\n');
    process.exitCode = 2;

    return;
  }

  process.stdout.write(`${ [`--test-concurrency=${ String(atOnce) }`, ...named].join('\n') }\n`);
}

function readPart(text: string): Omit<Part, 'atOnce'> | undefined {
  const [, number, count] = /^([1-9]\d*)\/([1-9]\d*)$/.exec(text) ?? [];
  const part = { number: Number(number), count: Number(count) };

  return part.number <= part.count ? part : undefined;
}

main();
