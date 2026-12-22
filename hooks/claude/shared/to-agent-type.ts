// The plugin whose agents/ directory defines the roster.
export const AGENT_PLUGIN = 'orchestra';

// The agent definitions of the plugin's agents/ directory, by file name.
export const ROSTER = [
  'bug-hunter', 'builder', 'codex', 'diff-reviewer', 'finisher', 'mcp-operator', 'plan-reviewer',
  'plan-writer', 'reader', 'research-writer', 'runner', 'web-researcher',
] as const;

export type RosterAgent = (typeof ROSTER)[number];

// The agent type Claude Code launches a roster agent as: the plugin's name, a
// colon and the agent's file name.
export function toAgentType(agent: RosterAgent): string {
  return `${ AGENT_PLUGIN }:${ agent }`;
}
