// The reasons the guard gives the model for a tool call it does not let
// run, beside those it shares with the Bash guard in guard-reasons.ts: the
// causes of a skip, each read after the skip line there, the refusal for the
// size of the copies, and the refusal of an ExitWorktree that removes.
export const toolReasons = {
  mcp: {
    others: 'this MCP tool may send a change off the machine',
    money: 'this MCP tool may spend money',
  },
  size: (megabytes: number, limitMegabytes: number): string => 'the copies this step needs '
    + `come to ${ String(megabytes) } MB, over the limit of ${ String(limitMegabytes) } MB `
    + 'for one step',
  exitWorktreeRemove: 'ExitWorktree with action remove deletes the worktree with the files '
    + 'git ignores in it, which no restore point holds, so an afk run refuses it; retry with '
    + 'action keep',
};
