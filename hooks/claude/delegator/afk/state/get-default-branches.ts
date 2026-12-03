import { runGit } from '../../../../shared/git/run-git.ts';

const ALWAYS = ['refs/heads/main', 'refs/heads/master'];
const REMOTES = 'refs/remotes/';
const HEAD_SUFFIX = '/HEAD';
const BRANCHES = 'refs/heads/';
const SUCCESS = 0;
const NOT_FOUND = 1;

// The branches that count as the default, as full refs: main and master
// always, plus init.defaultBranch and the branch every remote's HEAD names.
// The rule is the branch hook's, in hooks/git/branch/get-default-branches.ts,
// which a claude hook may not import; the two change together, and a test
// holds them to the same answers. Git runs with env. A git command that
// fails, or a remote HEAD that points outside its remote, throws.
export function getDefaultBranches(projectRoot: string, env: NodeJS.ProcessEnv): string[] {
  const config = runGit(['config', '--get', 'init.defaultBranch'], projectRoot, env);

  if (config.status !== SUCCESS && config.status !== NOT_FOUND) {
    throw new Error(`git config --get init.defaultBranch in ${ projectRoot }: `
      + `exit ${ String(config.status) }`);
  }

  const name = config.status === SUCCESS ? config.stdout.trim() : '';
  const configured = name === '' ? [] : [`${ BRANCHES }${ name }`];
  const refsArgs = ['for-each-ref', '--format=%(refname) %(symref)', 'refs/remotes'];
  const refs = runGit(refsArgs, projectRoot, env);

  if (refs.status !== SUCCESS) {
    throw new Error(`git ${ refsArgs.join(' ') } in ${ projectRoot }: `
      + `exit ${ String(refs.status) }`);
  }

  return [...ALWAYS, ...configured, ...getRemoteHeads(refs.stdout)];
}

// Whether the branch, a short name, is one of the default branches, ignoring
// case: some servers and file systems fold it, so MAIN is main. The twin is
// isDefaultBranch in hooks/git/branch/get-default-branches.ts, which takes a
// full ref; the test holds the two to the same answers.
export function isDefaultBranch(defaultBranches: readonly string[], branch: string): boolean {
  const ref = `${ BRANCHES }${ branch }`.toLowerCase();

  return defaultBranches.some((known) => known.toLowerCase() === ref);
}

// The branch each remote HEAD in the for-each-ref lines names, as refs/heads/.
function getRemoteHeads(lines: string): string[] {
  const heads: string[] = [];

  for (const line of lines.split('\n')) {
    const [refname = '', symref = ''] = line.split(' ');

    if (!refname.endsWith(HEAD_SUFFIX) || symref === '') {
      continue;
    }

    const remote = refname.slice(REMOTES.length, -HEAD_SUFFIX.length);
    const prefix = `${ REMOTES }${ remote }/`;

    if (!symref.startsWith(prefix) || symref === prefix) {
      throw new Error(`cannot read the default branch: ${ refname } points to ${ symref }`);
    }

    heads.push(`${ BRANCHES }${ symref.slice(prefix.length) }`);
  }

  return heads;
}
