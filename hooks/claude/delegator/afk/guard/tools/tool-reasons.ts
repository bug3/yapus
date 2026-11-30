// The reasons the guard gives the model for a tool call it does not let
// run: the causes of a skip, each read after the skip line of the Bash
// guard's reasons, and the refusals of a write through a dangling link and
// of a write to a file of the run.
export const toolReasons = {
  mcp: {
    others: 'this MCP tool may send a change off the machine',
    money: 'this MCP tool may spend money',
  },
  size: (megabytes: number, limitMegabytes: number): string => 'the copies this step needs '
    + `come to ${ String(megabytes) } MB, over the limit of ${ String(limitMegabytes) } MB `
    + 'for one step',
  // The Bash guard's repair for M17 words the same refusal; one of the two
  // goes when both have landed.
  danglingLink: (path: string): string => `${ path } is a link to a file that does not exist; `
    + 'retry with the real path',
  // The Bash guard's repair for M19 words the same refusal.
  runFile: (path: string): string => `${ path } is a file of the run, which only the run's own `
    + 'programs write; use the record command',
};
