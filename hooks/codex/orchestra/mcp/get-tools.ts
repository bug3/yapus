import { roles } from '../roles/roles.ts';

const NAMES = ['start', 'status', 'result', 'cancel', 'reconnect'] as const;

export function getTools(): readonly object[] {
  const controls = NAMES.map((name) => ({
    name,
    description: name === 'start'
      ? 'Start a fresh worker. On macOS builder and finisher commit in a job folder of their '
        + 'own and runner runs its check in one; elsewhere builder and finisher return a '
        + 'proposal. The parent lands or applies, tests and reviews the work.'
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

  return [...controls, {
    name: 'dive', description: 'Research 3 to 12 repository or public web questions. '
      + 'Supply paths for repository questions and omit them for lane "web". '
      + 'Use result to check the returned id.',
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
    inputSchema: {
      type: 'object', required: ['plan', 'questions'], additionalProperties: false,
      properties: {
        plan: { type: 'string' },
        questions: { type: 'array', minItems: 3, maxItems: 12, items: {
          type: 'object', properties: {
            lane: { type: 'string', enum: ['repository', 'web'] },
            question: { type: 'string' }, paths: { type: 'array', items: { type: 'string' } },
          }, required: ['question'], additionalProperties: false,
          oneOf: [
            { properties: { lane: { const: 'repository' } }, required: ['paths'] },
            { properties: { lane: { const: 'web' } }, required: ['lane'],
              not: { required: ['paths'] } },
          ],
        } },
      },
    },
  }];
}
