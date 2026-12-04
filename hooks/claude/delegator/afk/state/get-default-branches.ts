import { runGit } from '../../../../shared/git/run-git.ts';

const ALWAYS = ['refs/heads/main', 'refs/heads/master'];
const REMOTES = 'refs/remotes/';
const HEAD_SUFFIX = '/HEAD';
const BRANCHES = 'refs/heads/';
const ORIGIN_HEAD = `${ REMOTES }origin${ HEAD_SUFFIX }`;
const ORIGIN = `${ REMOTES }origin/`;
// The default branch when neither the origin HEAD nor init.defaultBranch
// names one that exists, in this order, when it exists.
const FALLBACKS = ['main', 'master'] as const;
const SUCCESS = 0;
const NOT_FOUND = 1;

// What git says of the default branches: init.defaultBranch, empty when
// unset, and every ref under refs/heads and refs/remotes, each with the ref
// a symbolic one names, else empty.
export interface DefaultReads {
  readonly configured: string;
  readonly refs: readonly Ref[];
}

interface Ref {
  readonly name: string;
  readonly target: string;
}

// The branches that count as the default, as full refs: main and master
// always, plus init.defaultBranch and the branch every remote's HEAD names.
// The rule is the branch hook's, in hooks/git/branch/get-default-branches.ts,
// which a claude hook may not import; the two change together, and a test
// holds them to the same answers. Git runs with env. A git command that
// fails, or a remote HEAD that points outside its remote, throws.
export function getDefaultBranches(projectRoot: string, env: NodeJS.ProcessEnv): string[] {
  return listDefaultBranches(readDefaults(projectRoot, env));
}

// getDefaultBranches's answer from reads already made; runs no git, and
// throws on a remote HEAD that points outside its remote.
export function listDefaultBranches(reads: DefaultReads): string[] {
  const { configured, refs } = reads;
  const remotes = refs.filter(({ name }) => name.startsWith(REMOTES));

  return [
    ...ALWAYS,
    ...(configured === '' ? [] : [`${ BRANCHES }${ configured }`]),
    ...getRemoteHeads(remotes),
  ];
}

// The default branch a waiting sub-plan branch merges, a short name, and
// whether origin has it, since only then can its command merge it from there.
export interface DefaultBranch {
  readonly name: string;
  readonly isOnOrigin: boolean;
}

// The one default branch a waiting sub-plan branch merges: the branch the
// origin HEAD names, since every ready command pushes to origin, else
// init.defaultBranch, each only when it exists locally or on origin; else
// main, else master, when it exists locally; else undefined. Takes the reads
// getDefaultBranches makes, runs no git, and throws as it throws.
export function getDefaultBranch(reads: DefaultReads): DefaultBranch | undefined {
  const { configured, refs } = reads;
  const names = new Set(refs.map(({ name }) => name));
  const fromOrigin = getRemoteHeads(refs.filter(({ name }) => name === ORIGIN_HEAD))
    .map((ref) => ref.slice(BRANCHES.length));
  const named = [...fromOrigin, configured].find((branch) => branch !== ''
    && (names.has(`${ BRANCHES }${ branch }`) || names.has(`${ ORIGIN }${ branch }`)));
  const name = named ?? FALLBACKS.find((branch) => names.has(`${ BRANCHES }${ branch }`));

  return name === undefined ? undefined : { name, isOnOrigin: names.has(`${ ORIGIN }${ name }`) };
}

// Whether the branch, a short name, is one of the default branches, ignoring
// case: some servers and file systems fold it, so MAIN is main. The twin is
// isDefaultBranch in hooks/git/branch/get-default-branches.ts, which takes a
// full ref; the test holds the two to the same answers.
export function isDefaultBranch(defaultBranches: readonly string[], branch: string): boolean {
  const ref = `${ BRANCHES }${ branch }`.toLowerCase();

  return defaultBranches.some((known) => known.toLowerCase() === ref);
}

// What git says of the default branches in the project, run with env; a git
// command that fails throws.
export function readDefaults(projectRoot: string, env: NodeJS.ProcessEnv): DefaultReads {
  const config = runGit(['config', '--get', 'init.defaultBranch'], projectRoot, env);

  if (config.status !== SUCCESS && config.status !== NOT_FOUND) {
    throw new Error(`git config --get init.defaultBranch in ${ projectRoot }: `
      + `exit ${ String(config.status) }`);
  }

  const refsArgs = ['for-each-ref', '--format=%(refname) %(symref)', 'refs/heads', 'refs/remotes'];
  const refs = runGit(refsArgs, projectRoot, env);

  if (refs.status !== SUCCESS) {
    throw new Error(`git ${ refsArgs.join(' ') } in ${ projectRoot }: `
      + `exit ${ String(refs.status) }`);
  }

  return {
    configured: config.status === SUCCESS ? config.stdout.trim() : '',
    refs: refs.stdout.split('\n').filter((line) => line !== '').map((line) => {
      const [name = '', target = ''] = line.split(' ');

      return { name, target };
    }),
  };
}

// The branch each remote HEAD among the remote refs names, as refs/heads/.
function getRemoteHeads(refs: readonly Ref[]): string[] {
  const heads: string[] = [];

  for (const { name: refname, target: symref } of refs) {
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
