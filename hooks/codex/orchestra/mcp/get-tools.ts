import { roles } from '../roles/roles.ts';

const NAMES = ['start', 'status', 'result', 'cancel', 'reconnect'] as const;

export function getTools(): readonly object[] {
  return NAMES.map((name) => ({
    name,
    description: name === 'start'
      ? 'Start a fresh read-only worker. Proposals need the parent to apply and test them.'
      : `Orchestra job ${ name }. Use the id returned by start. A pending result is not approval.`,
    annotations: { readOnlyHint: name !== 'cancel', destructiveHint: false, openWorldHint: false },
    inputSchema: name === 'start' ? {
      type: 'object', properties: {
        role: { type: 'string', enum: Object.keys(roles) },
        depth: { type: 'string', enum: ['standard', 'deep'] },
        tool: { type: 'string' }, call: { type: 'string' }, command: { type: 'string' },
        plan: { type: 'string' },
        work: { type: 'string' }, slice: { type: 'string' }, base: { type: 'string' },
        paths: { type: 'array', items: { type: 'string' } },
        criteria: { type: 'string', description: 'Acceptance criteria. No conversation history.' },
      }, required: ['role', 'criteria'], additionalProperties: false,
    } : {
      type: 'object', properties: { id: { type: 'string' } },
      required: ['id'], additionalProperties: false,
    },
  }));
}
