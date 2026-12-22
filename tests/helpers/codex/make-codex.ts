import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { makeTempDir } from '../make-temp-dir.ts';

interface Options {
  readonly account?: string;
  readonly limits?: Readonly<Record<string, unknown>>;
  readonly answer?: Readonly<Record<string, unknown>>;
  readonly events?: string;
  readonly stderr?: string;
  readonly raw?: string;
  readonly gate?: string;
  readonly delayMs?: number;
  readonly exitCode?: number;
}

const LIMITS = {
  ordinaryUsageAllowed: true,
  rateLimits: { primary: { usedPercent: 19, windowDurationMins: 10080, resetsAt: 1798325803 } },
} as const;
const ANSWER = { status: 'DONE', verdict: 'none', summary: 'done', answer: 'yes' } as const;

// A directory for PATH and one JSON line per call with args, stdin and env
// names. account is the account type or signed-out; limits is the whole
// rateLimits/read reply. Both commands delay their last reply by delayMs.
export function makeCodex(
  t: TestContext,
  options: Options = {},
): { readonly bin: string; readonly log: string } {
  const bin = makeTempDir(t);
  const log = join(bin, 'calls.jsonl');
  const { account = 'chatgpt', limits = LIMITS, answer = ANSWER } = options;
  const { delayMs = 0, exitCode = 0 } = options;

  const raw = join(bin, 'answer.json');
  const events = options.events ?? JSON.stringify({
    type: 'turn.completed',
    usage: { input_tokens: 41000, cached_input_tokens: 200, output_tokens: 203 },
  });

  writeFileSync(raw, options.raw ?? JSON.stringify(answer));
  writeFileSync(log, '');
  writeFileSync(join(bin, 'codex'), `#!${ process.execPath }
const fs = require('node:fs');
const args = process.argv.slice(2);
const env = Object.keys(process.env);
const type = ${ JSON.stringify(account) };
const log = stdin => fs.appendFileSync(${ JSON.stringify(log) },
  JSON.stringify({ args, stdin, env }) + '\\n');
if (args[0] === 'app-server') {
  const replies = {
    initialize: {},
    'account/read': { account: type === 'signed-out' ? null : { type }, requiresOpenaiAuth: true },
    'account/rateLimits/read': ${ JSON.stringify(limits) }
  };
  let stdin = '';
  require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
    stdin += line + '\\n';
    const { id, method } = JSON.parse(line);
    if (id === undefined) return;
    const last = method === 'account/rateLimits/read'
      || (method === 'account/read' && type !== 'chatgpt');
    if (last) log(stdin);
    setTimeout(() => console.log(JSON.stringify({ id, result: replies[method] })),
      last ? ${ String(delayMs) } : 0);
  });
} else if (args[0] === 'exec') {
  log(fs.readFileSync(0, 'utf8'));
  const gate = ${ JSON.stringify(options.gate ?? '') };
  const until = Date.now() + 10000;
  setTimeout(function finish() {
    if (gate && !fs.existsSync(gate) && Date.now() < until) return setTimeout(finish, 5);
    process.stderr.write(${ JSON.stringify(options.stderr ?? '') });
    if (!${ String(exitCode) }) {
      const index = args.findIndex(arg => arg === '-o' || arg === '--output-last-message');
      if (index >= 0) fs.copyFileSync(${ JSON.stringify(raw) }, args[index + 1]);
    }
    console.log(${ JSON.stringify(events) });
    process.exitCode = ${ String(exitCode) };
  }, ${ String(delayMs) });
} else process.exit(1);
`, { mode: 0o700 });

  return { bin, log };
}
