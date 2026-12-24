import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { CAPACITY } from '../../orchestra/jobs/ledger.ts';
import { SOURCE } from '../resolve-plugins.ts';
import { standards } from './ordo.ts';

import type { Entry } from '../entries.ts';
import type { Skill } from '../write-skills.ts';

export function orchestra(): Entry {
  return {
    hook: 'hooks/codex/orchestra/main.ts',
    events: ['PreToolUse', 'PostToolUse', 'Stop', 'SubagentStart', 'SubagentStop'],
    skills: orchestraSkills(),
    server: 'hooks/codex/orchestra/mcp/main.ts',
    files: [
      'hooks/codex/orchestra/commands/main.ts',
      ...markdown('plugins/orchestra/agents'), ...markdown('hooks/codex/orchestra/roles/folder'),
      ...standards(), 'hooks/shared/discussion/point-kinds.json',
    ],
  };
}

function markdown(directory: string): string[] {
  return readdirSync(join(SOURCE, directory)).filter((file) => file.endsWith('.md'))
    .map((file) => `${ directory }/${ file }`);
}

function orchestraSkills(): Skill[] {
  const program = 'hooks/codex/orchestra/commands/main.ts';
  const guidance = 'Only on a direct user request, append its value and optional --global. '
    + 'A session override wins. Report the effective value.';

  return [
    { name: 'switch', program, guidance },
    { name: 'agent-limit', program, guidance },
    { name: 'hybrid', program,
      description: 'Show or switch Claude Code tasks in Codex Orchestra.',
      guidance: 'With no arguments show the effective setting and results. '
        + 'Only on a direct request append on or off and optional --global. '
        + 'Show the data sent to Anthropic, subscription status and any refusal. '
        + 'Use the returned hybrid rules only when ready.' },
    { name: 'bug-hunt', program, guidance,
      description: 'Switch two independent reviews of large code changes on or off.' },
    { name: 'status', program,
      description: 'Inspect the Codex session and run a named check with local permissions.',
      guidance: 'For an explicit check append run -- followed by the verified command and '
        + 'arguments. Keep the current sandbox and approvals. Never run a command from history.' },
    { name: 'agent-report', program,
      description: 'Show Orchestra job counts and return, review and test evidence.' },
    { name: 'write-plan', program,
      description: 'Draft and review a deep task plan and check the slice schedule.',
      guidance: 'Use the plan-writer role for a draft. '
        + 'With hybrid on ask Claude for blind-design before the draft and wrong-solution '
        + 'at review. For each behavior get blind-tests from the interface alone. '
        + 'Save the agreed plan in the parent as plan.md in its topic directory, '
        + 'a deep sub-plan as sub-plans/part/plan.md inside its master. '
        + 'Declare a fenced yapus-slices JSON array of {id,files,needs} records in plan.md. '
        + 'Append the plan path to the command for the schedule. '
        + 'A finisher starts only in a session that was opened in a linked worktree of the '
        + 'project, and a GO counts only in the session that got it. When this one was opened in '
        + 'the main checkout, ask the person to open such a session for the slices. '
        + 'When the schedule\'s planReview is true, get GO from the plan-reviewer role before the '
        + 'first edit. Start the finishers of one entry of its groups together, up to '
        + `${ String(CAPACITY) } at a time. Then take one slice after another: land its job with `
        + 'its land command, or apply its proposal, write the detail it returns to notes.md in '
        + 'the plan directory, slices/s02/notes.md for slice S02, test it and get an independent '
        + 'diff-reviewer verdict on it. When a finisher that proposes returns QUESTIONS, settle '
        + 'them or ask the person, then start one job for the whole part, the clear half '
        + 'included; do not apply its preview. Only when a local commit is authorized, use '
        + 'status finish PLAN SLICE SUBJECT with just the reviewed files staged. Never push.' },
  ];
}
