// The reasons the guard gives the model for a tool call it does not let
// run, beside those it shares with the Bash guard in guard-reasons.ts: the
// causes of a skip, each read after the skip line there, and the refusal for
// the size of the copies.
export const toolReasons = {
  mcp: {
    others: 'this MCP tool may send a change off the machine',
    money: 'this MCP tool may spend money',
  },
  size: (megabytes: number, limitMegabytes: number): string => 'the copies this step needs '
    + `come to ${ String(megabytes) } MB, over the limit of ${ String(limitMegabytes) } MB `
    + 'for one step',
};
