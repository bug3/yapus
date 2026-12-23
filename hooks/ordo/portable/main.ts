import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { getFirstLine } from '../../shared/get-first-line.ts';
import { projectIdentity } from '../../shared/history/project-identity.ts';
import { getRulesDirectory } from '../../shared/hooks-path/get-rules-directory.ts';
import { getExclusionPath } from '../../shared/exclusion/get-exclusion-path.ts';
import { readExclusions } from '../../shared/exclusion/read-exclusions.ts';
import { getConfigDirectory } from '../../shared/state/get-config-directory.ts';
import { getChangedExclusions, writeExclusions } from '../exclusion/write-exclusions.ts';
import { runProject } from '../repo/apply/run-project.ts';
import { languages } from '../repo/language/languages.ts';
import { installMachine } from './install-machine.ts';

function main(): readonly string[] {
  const root = join(import.meta.dirname, '../../..');
  const [action, argument, ...extra] = process.argv.slice(2);
  const { env } = process;
  const home = env.HOME ?? '';
  const language = languages.find((name) => name === argument);

  if (!isAbsolute(home) || extra.length > 0 || (argument !== undefined
    && (language === undefined || action !== 'repo'))) {
    throw new Error('Set HOME. Use machine, upgrade, repo [typescript|go], include or exclude');
  }

  if (action === 'machine' || action === 'upgrade') {
    return installMachine(root, action, env);
  }

  const project = projectIdentity(process.cwd(), env);

  if (!project.git) {
    throw new Error('Run this command inside the project repository');
  }

  if (action === 'repo') {
    if (existsSync(join(project.directory, '.config/yapus/ordo/version'))) {
      throw new Error('Unexpected Ordo stamp. Check the project setup before installing');
    }

    const outcome = runProject(root, project.directory, { env, requested: language });

    if (outcome.status !== 0) {
      throw new Error(outcome.lines.join(' '));
    }

    return outcome.lines;
  }

  if (action !== 'exclude' && action !== 'include') {
    throw new Error('Use machine, upgrade, repo, include or exclude');
  }

  const config = getConfigDirectory(env);

  if (config !== undefined && existsSync(getRulesDirectory(config))) {
    const text = execFileSync(process.execPath, [
      join(root, 'hooks/ordo/exclusion/main.ts'), project.directory, action,
    ], {
      env, encoding: 'utf8', timeout: 10000,
      // See hooks/shared/git/run-git.ts.
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    return [text.trimEnd()];
  }

  const file = getExclusionPath(home);
  const current = readExclusions(file);

  if ('violation' in current) {
    throw new Error(current.violation);
  }

  const roots = getChangedExclusions(current.roots, project.primary, action);

  if (roots !== undefined) {
    writeExclusions(file, roots);
  }

  return [`Ordo ${ action } for ${ project.primary } and its worktrees`];
}

try {
  process.stdout.write(`${ main().join('\n') }\n`);
} catch (error) {
  process.stderr.write(`Ordo setup failed. ${ getFirstLine(error) }\n`);
  process.exitCode = 2;
}
