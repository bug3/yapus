// The variables a git hook exports that point git at another repository, work
// tree, index or object store.
const REDIRECTING_VARIABLES: ReadonlySet<string> = new Set([
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_COMMON_DIR',
  'GIT_DIR',
  'GIT_INDEX_FILE',
  'GIT_NAMESPACE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_PREFIX',
  'GIT_WORK_TREE',
]);

// The environment the run's git calls run in: env without the variables that
// would send a call elsewhere. The caller's git configuration stays, a global
// config GIT_CONFIG_GLOBAL names and a -c value included, and so does an
// identity given in the environment, so git sees what the person's own git
// sees.
export function getCallerGitEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => !REDIRECTING_VARIABLES.has(name)),
  );
}
