import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { execWithInput } from '../../../hooks/shared/spawn/spawn-with-input.ts';
import { SOURCE } from '../../../hooks/codex/package/resolve-plugins.ts';
import { getGitEnv, runGit } from '../../helpers/run-git.ts';

export function unpackTree(temp: string, ref: string): string {
  const commit = runGit(['rev-parse', '--verify', '--end-of-options', `${ ref }^{commit}`],
    SOURCE).trim();
  const path = join(temp, commit);
  const options = { env: getGitEnv(process.env), timeout: 30000, maxBuffer: 64 * 1024 * 1024 };
  const archive = execFileSync('git', [
    'archive', '--format=tar', commit, '.claude-plugin', 'hooks', 'plugins', 'standards',
    'package.json',
  ], { ...options, cwd: SOURCE });

  mkdirSync(path);
  execWithInput('tar', ['-xf', '-'], { ...options, input: archive, cwd: path });

  return path;
}
