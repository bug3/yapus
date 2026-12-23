import { join } from 'node:path';
import type { Probe, Step } from '../../fixtures/start-provider.ts';
import { toolReplies } from '../../fixtures/tool-replies.ts';

export const NAMESPACE = 'mcp__yapus_orchestra';

export const PLAN = '2026-12/checks';

export const QUESTIONS = ['export', 'result', 'parameter'].map((subject) => ({
  question: `What is the ${ subject }?`, paths: ['src/words.ts'],
}));

export function script(probe: Probe, root: string): Step {
  const last = probe.messages.at(-1) ?? '';

  if (probe.messages.length === 1) {
    return { name: 'dive', namespace: NAMESPACE, args: { plan: PLAN, questions: QUESTIONS } };
  }

  if (last.includes('fixture-task')) {
    const reply = toolReplies(last).at(-1);

    if (reply?.state === 'completed' && !last.includes('"name":"exec_command"')) {
      const tool = join(root, 'hooks/codex/contextus/commands/main.ts');

      return { name: 'exec_command', args: {
        cmd: `node "${ tool }" deep-dive ${ String(reply.id) }`,
      } };
    }

    if (reply?.state !== 'running') {
      return 'finish';
    }

    return { name: 'result', namespace: NAMESPACE, args: { id: reply.id } };
  }

  if (last.includes('Verify only this claim')) {
    const evidence = 'Shown: src/words.ts:2 return words;\nVerdict: supported';

    return { text: JSON.stringify({ evidence }) };
  }

  if (last.includes('unresolved questions')) {
    return { text: JSON.stringify({ followUps: [] }) };
  }

  const subject = QUESTIONS.find((item) => last.includes(item.question));

  return { text: JSON.stringify({ claims: [{
    path: 'src/words.ts', line: 2, endLine: 2, excerpt: 'return words;',
    claim: `Returns words for ${ subject?.question ?? 'input' }`,
  }] }) };
}
