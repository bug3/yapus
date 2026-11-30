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
  extractTarget: (directory: string): string => `extracting into ${ directory } could overwrite `
    + 'files no restore point holds; extract into the repository or a new directory',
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
  },
  credentials: {
    command: 'this command touches credentials',
    path: (path: string): string => `${ path } holds credentials`,
  },
};
