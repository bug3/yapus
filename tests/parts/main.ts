import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getPart, type Part } from './get-part.ts';
import long from './long-files.json' with { type: 'json' };

const ROOT = join(import.meta.dirname, '..', '..');
const USAGE = 'tests/parts: takes all|live <part>/<count>, such as all 1/10';
// A file whose tests run against the real Codex CLI takes them as `live` from this module.
const LIVE = /import \{[^}]*\blive\b[^}]*\} from '[^']*fixtures\/make-lab\.ts'/;
const PATTERNS = { all: 'tests/**/*.test.ts', live: 'tests/codex/**/*.test.ts' } as const;

// Prints the test files of one part, a line each, for CI's jobs to run.
function main(): void {
  const [suite, wanted = '', ...extra] = process.argv.slice(2);
  const part = readPart(wanted);

  if ((suite !== 'all' && suite !== 'live') || part === undefined || extra.length > 0) {
    process.stderr.write(`${ USAGE }\n`);
    process.exitCode = 2;

    return;
  }

  const found = globSync(PATTERNS[suite], { cwd: ROOT });
  const files = suite === 'all' ? found
    : found.filter((file) => LIVE.test(readFileSync(join(ROOT, file), 'utf8')));

  process.stdout.write(`${ getPart(files, long[suite], part).join('\n') }\n`);
}

function readPart(text: string): Part | undefined {
  const [, number, count] = /^([1-9]\d*)\/([1-9]\d*)$/.exec(text) ?? [];
  const part = { number: Number(number), count: Number(count) };

  return part.number <= part.count ? part : undefined;
}

main();
