// A word the shell reads as itself, with no quoting.
const PLAIN_WORD = /^[\w./-]+$/u;

// The command lines for the person to run on return, since a run sends
// nothing off the machine: one that pushes the branch and opens its pull
// request, and one that merges it once the checks pass.
export interface ReadyCommands {
  readonly push: string;
  readonly merge: string;
}

// The ready commands of the branch, quoted for the shell where it needs it;
// none for a name that starts with "-", which git would read as an option
// however it is quoted.
export function getReadyCommands(branch: string): ReadyCommands | undefined {
  if (branch.startsWith('-')) {
    return undefined;
  }

  const word = toShellWord(branch);

  return {
    push: `git push -u origin ${ word } && gh pr create --fill`,
    merge: `gh pr merge ${ word }`,
  };
}

// The text as one word of the shell, quoted where the shell would read it
// otherwise.
function toShellWord(text: string): string {
  return PLAIN_WORD.test(text) ? text : `'${ text.replaceAll("'", "'\\''") }'`;
}
