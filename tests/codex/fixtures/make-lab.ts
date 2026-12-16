import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import type { TestContext } from 'node:test';
import { makeTempDir } from '../../helpers/make-temp-dir.ts';
import { runGit } from '../../helpers/run-git.ts';

export const live = {
  skip: process.env.YAPUS_CODEX_LIVE !== '1' && 'opt in with YAPUS_CODEX_LIVE=1',
  timeout: 60000,
} as const;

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
  const root = realpathSync(makeTempDir(t));
  const cwd = join(root, 'project');
  const codex = join(root, 'codex');
  const cli = process.env.YAPUS_CODEX_BIN ?? 'codex';
  const path = process.env.PATH ?? '';
  const env = {
    HOME: join(root, 'home'),
    CODEX_HOME: codex,
    CLAUDE_CONFIG_DIR: join(root, 'claude'),
    TMPDIR: join(root, 'tmp'),
    PATH: isAbsolute(cli) ? `${ dirname(cli) }:${ path }` : path,
    SHELL: '/bin/bash',
    LANG: 'en_US.UTF-8',
    GIT_CONFIG_GLOBAL: join(root, 'gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
  };

  for (const directory of [codex, cwd, env.HOME, env.TMPDIR]) {
    mkdirSync(directory, { mode: 0o700 });
  }

  runGit(['init', '--quiet'], cwd);
  runGit(['config', 'user.name', 'Lab'], cwd);
  runGit(['config', 'user.email', 'test@example.invalid'], cwd);
  mkdirSync(join(cwd, 'src'));
  writeFileSync(join(cwd, 'src/words.ts'), BEFORE);
  runGit(['add', '.'], cwd);
  runGit(['commit', '-qm', 'test(tests): add a fixture'], cwd);

  return { root, cwd, codex, env, cli };
}
