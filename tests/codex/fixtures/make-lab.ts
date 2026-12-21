import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import type { TestContext } from 'node:test';
import { CODEX_FOLDER } from '../../../hooks/shared/store/layout/harness-homes.ts';
import { initRepo } from '../../helpers/make-temp-repo.ts';
import { runGit } from '../../helpers/run-git.ts';

export const live = {
  skip: process.env.YAPUS_CODEX_LIVE !== '1' && 'opt in with YAPUS_CODEX_LIVE=1',
  timeout: 60000,
} as const;

const LAB_CONFIG: readonly (readonly [string, string])[] = [
  ['user.name', 'Lab'],
  ['user.email', 'test@example.invalid'],
];

export interface Lab {
  readonly root: string;
  readonly cwd: string;
  readonly codex: string;
  readonly cli: string;
  readonly env: NodeJS.ProcessEnv;
}

export const BEFORE = 'export function firstLetters(words: string[]) {\n  return words;\n}\n';

export const PATCH = `*** Begin Patch
*** Update File: src/words.ts
@@
-export function firstLetters(words: string[]) {
-  return words;
+export function firstLetters(words: readonly string[]) {
+  return words.map((word) => word.slice(0, 1));
 }
*** End Patch`;

export function makeLab(t: TestContext): Lab {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'yapus-client-')));

  // The CLI may still be closing its local database after exec exits.
  t.after(() => {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 });
  });
  const cwd = join(root, 'project');
  const home = join(root, 'home');
  // Codex's own place under the home directory, so a path that a hook judges
  // reads as it does on a person's machine.
  const codex = join(home, CODEX_FOLDER);
  const cli = process.env.YAPUS_CODEX_BIN ?? 'codex';
  const path = process.env.PATH ?? '';
  const env = {
    HOME: home,
    CODEX_HOME: codex,
    CLAUDE_CONFIG_DIR: join(root, 'claude'),
    TMPDIR: join(root, 'tmp'),
    PATH: isAbsolute(cli) ? `${ dirname(cli) }:${ path }` : path,
    SHELL: '/bin/bash',
    LANG: 'en_US.UTF-8',
    GIT_CONFIG_GLOBAL: join(root, 'gitconfig'),
    // Block background catalog downloads. Only local Git and loopback fixtures are used.
    GIT_ALLOW_PROTOCOL: 'file',
    HTTP_PROXY: 'http://127.0.0.1:1',
    HTTPS_PROXY: 'http://127.0.0.1:1',
    NO_PROXY: '127.0.0.1,localhost,::1',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
  };

  for (const directory of [home, codex, cwd, env.TMPDIR]) {
    mkdirSync(directory, { mode: 0o700 });
  }

  initRepo(cwd, LAB_CONFIG);
  mkdirSync(join(cwd, 'src'));
  writeFileSync(join(cwd, 'src/words.ts'), BEFORE);
  runGit(['add', '.'], cwd);
  runGit(['commit', '-qm', 'test(tests): add a fixture'], cwd);

  return { root, cwd, codex, env, cli };
}
