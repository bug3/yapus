import { roles } from '../roles/roles.ts';
import { uses } from '../hybrid/uses.ts';

const NAMES = ['start', 'status', 'result', 'cancel', 'reconnect'] as const;

export function getTools(): readonly object[] {
  const controls = NAMES.map((name) => ({
    name,
    description: name === 'start'
      ? 'Start a fresh worker. On macOS builder and finisher commit in a job folder of their '
        + 'own and runner runs its check in one; elsewhere builder and finisher return a '
        + 'proposal. The parent lands or applies the work, tests it and has a diff-reviewer '
        + 'judge it.'
      : `Orchestra job ${ name }. Use the id returned by start. A pending result is not approval.`,
    // A start reads the checkout and keeps output in job storage. Applying a proposal
    // is a separate operation. The brief can leave the machine.
    annotations: {
      readOnlyHint: name !== 'cancel', destructiveHint: false, openWorldHint: name === 'start',
    },
    inputSchema: name === 'start' ? {
      type: 'object', properties: {
        role: { type: 'string', enum: [...Object.keys(roles), 'claude'] },
        use: { type: 'string', enum: Object.keys(uses),
          description: 'Required for claude only, when hybrid is on. Anthropic receives the '
            + 'brief and selected files, or the diff for bug-hunt. Omit paths for deep-dive.' },
        depth: { type: 'string', enum: ['standard', 'deep'] },
        tool: { type: 'string' }, call: { type: 'string' }, command: { type: 'string' },
        finishItem: { type: 'string', description: 'For diff-reviewer only. Use the active '
          + 'run\'s prepared patch and criterion for this finish item, such as F1.' },
        plan: { type: 'string' },
        work: { type: 'string' }, slice: { type: 'string' }, base: { type: 'string' },
        paths: { type: 'array', items: { type: 'string' },
          description: 'Relative file paths. A reader, a plan-writer, a plan-reviewer and a '
            + 'research-writer see these files alone, and a builder or finisher may change no '
            + 'other. A diff-reviewer and a bug-hunter read the whole diff instead, a runner '
            + 'reads its folder, and a web-researcher takes no paths.' },
        criteria: { type: 'string',
          description: 'The whole task: the goal, the limits, the decisions taken, the acceptance '
            + 'criteria and, for a builder, the oracle command. The worker knows nothing else of '
            + 'this session. No conversation history. A proposal leaves out each part whose '
            + 'design, architecture, authentication, migration or dependency question the '
            + 'criteria leave open. The verdict is then QUESTIONS, the text of the result asks '
            + 'them, and its preview, when there is one, holds the patch of the other parts, not '
            + 'to be applied.' },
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
