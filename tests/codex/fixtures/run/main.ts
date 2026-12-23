import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'yapus-live-')));
const args = process.argv.slice(2);
const { TMPDIR } = process.env;
const isClaude = args[0] === '--claude';
const isComparison = args[0] === '--compare';

if (isClaude || isComparison) {
  args.shift();
}

const env = {
  PATH: process.env.PATH,
  HOME: join(ROOT, 'home'),
  CODEX_HOME: join(ROOT, 'codex'),
  CLAUDE_CONFIG_DIR: join(ROOT, 'claude'),
  TMPDIR: join(ROOT, 'tmp'),
  GIT_CONFIG_GLOBAL: join(ROOT, 'gitconfig'),
  GIT_CONFIG_NOSYSTEM: '1',
  YAPUS_CODEX_LIVE: isClaude ? '0' : '1',
  YAPUS_COMPARISON: isComparison ? '1' : '0',
  YAPUS_CLAUDE_LIVE: isClaude ? '1' : '0',
  YAPUS_VERSIONS_BASE: process.env.YAPUS_VERSIONS_BASE,
  YAPUS_CODEX_BIN: process.env.YAPUS_CODEX_BIN,
  // For the test files alone, by the rule of test:files: the labs give their clients an
  // environment of their own.
  NODE_COMPILE_CACHE: TMPDIR === undefined || TMPDIR === '' ? undefined
    : join(TMPDIR, 'yapus', 'node'),
  // Where the labs' installations are kept, for the length of this run.
  YAPUS_INSTALLED: join(ROOT, 'installed'),
};

try {
  const folders = [
    env.HOME, env.CODEX_HOME, env.CLAUDE_CONFIG_DIR, env.TMPDIR, env.YAPUS_INSTALLED,
  ];

  for (const path of folders) {
    mkdirSync(path, { mode: 0o700 });
  }

  const tests = args.length === 0 ? ['tests/codex/**/*.test.ts'] : args;
  const run = spawnSync(process.execPath, ['--test', '--test-concurrency=2', ...tests], {
    env, stdio: 'inherit', timeout: 1800000,
  });

  process.exitCode = run.status ?? 2;
} finally {
  rmSync(ROOT, { recursive: true, force: true });
}
