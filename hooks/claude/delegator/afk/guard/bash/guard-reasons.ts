// The reasons the guard gives the model for a step it does not let run.
export const guardReasons = {
  skip: (cause: string): string => `${ cause }: a run skips it and lists the command in its `
    + 'report for the person; go on with the work that does not depend on it',
  notLiteral: (word: string): string => `the guard cannot tell which path ${ word } names; `
    + 'retry with literal paths, with no variable, glob, command substitution or ~user, '
    + 'and without a cd the guard cannot follow',
  unreadable: (failure: string): string => `the guard cannot read this command (${ failure }); `
    + 'retry it with literal paths',
  criticalPath: (path: string): string => `${ path } is a critical path, which a run never `
    + 'removes or replaces; retry with a narrower path',
  cleanExclude: 'the guard cannot tell which files a git clean with an exclude removes; '
    + 'retry without -e or --exclude, or name the paths to clean',
  cleanVariable: 'the guard cannot tell which files a git clean behind a GIT_ variable '
    + 'removes; retry the command without the variable',
  cleanOption: 'the guard cannot tell which files a git clean behind -c, --config-env or '
    + '--exec-path removes; retry the command without that option',
  runItself: (wrapper: string): string => `the guard cannot read the command ${ wrapper } `
    + 'runs; run the command itself',
  pipedPaths: (program: string): string => `the guard cannot tell which paths ${ program } `
    + 'changes, since xargs reads them from a pipe; retry with the paths named in the command',
  danglingLink: (path: string): string => `${ path } is a link to a file that does not `
    + 'exist; retry with the real path',
  runFile: (path: string): string => `${ path } is a file of the run, which only the run's `
    + 'own programs write; use the record command',
  extractTarget: (directory: string): string => `extracting into ${ directory } could overwrite `
    + 'files no restore point holds; extract into the repository or a new directory',
  outsideCheckout: (subcommand: string, directory: string, workRoot: string): string => `git ${
    subcommand } in ${ directory } rewrites the checkout the session was opened in, which the `
    + `run's restore point does not hold; run it in the run's work tree ${ workRoot }`,
  others: {
    gitPush: 'git push sends commits off the machine',
    gitSendEmail: 'git send-email sends patches off the machine',
    gh: 'this gh command changes GitHub',
    ghApi: 'this gh api call writes to GitHub',
    publish: 'publishing sends a package off the machine',
    ssh: 'ssh runs commands on another machine',
    remoteCopy: 'this copies files to another machine',
    upload: 'this request sends data off the machine',
    dockerPush: 'docker push sends an image off the machine',
  },
  money: {
    nestedOff: 'nested Claude sessions are off for this run (--no-nested)',
    billed: 'a nested Claude session is billed on this login, not on a subscription',
    apiKey: 'this command names an API key, and a step run through an API key is billed',
  },
  credentials: {
    command: 'this command touches credentials',
    path: (path: string): string => `${ path } holds credentials`,
  },
};
