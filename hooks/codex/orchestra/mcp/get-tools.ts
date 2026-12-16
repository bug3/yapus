const NAMES = ['start', 'status', 'result', 'cancel', 'reconnect'] as const;

export function getTools(): readonly object[] {
  return NAMES.map((name) => ({
    name,
    description: name === 'start'
      ? 'Reserve one independent read-only review of the current Git diff and return a job id.'
      : `Orchestra job ${ name }. Use the id returned by start. A pending result is not approval.`,
    annotations: { readOnlyHint: name !== 'cancel', destructiveHint: false, openWorldHint: false },
    inputSchema: name === 'start' ? {
      type: 'object', properties: {
        role: { type: 'string', enum: ['diff-reviewer'] },
        criteria: { type: 'string', description: 'Acceptance criteria. No conversation history.' },
      }, required: ['role', 'criteria'], additionalProperties: false,
    } : {
      type: 'object', properties: { id: { type: 'string' } },
      required: ['id'], additionalProperties: false,
    },
  }));
}
