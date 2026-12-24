import { isHybridOn } from '../../../shared/settings/hybrid/is-hybrid-on.ts';
import { codexStateRoot } from '../../../shared/store/layout/machine-store.ts';
import { allowsClaude } from '../../autonomia/afk/read-session-run.ts';

export const NOTICE = 'Anthropic receives the brief and selected content, including the whole '
  + 'diff for a bug hunt. Use a Claude subscription with extra usage off.';

export const RULES = [
  `Hybrid mode is on. ${ NOTICE }`,
  'Use Orchestra start with role claude, use, criteria and optional project-relative paths. '
    + 'Poll result with its id. Never send secrets, private logs or previous conversations. '
    + 'Give the person’s relevant words without your conclusion. Work while Claude answers, '
    + 'and wait only where a skill names a wait. Verify its evidence. On BLOCKED report the '
    + 'reason and continue with Codex.',
  'Use discussion-reader at the start of a discussion and hold your first question, or the '
    + 'ok, for its answer at most 60 seconds once your points are ready. Use blind-design '
    + 'before a design or diagnosis, wrong-solution to challenge a plan, blind-tests before '
    + 'implementing a behavior and second-diagnosis when a check fails twice.',
  'Use hands with paths for files that no plan slice names and nobody else changes. A plan '
    + 'slice goes to a finisher. Check the proposal against the sources before applying it, '
    + 'then test and review the change.',
  'For a bug hunt use bug-hunt without paths alongside the required Codex reviewers. '
    + 'Only independent Codex approvals count. After starting a Contextus dive, use deep-dive '
    + 'without paths and give its exact public web question as criteria. Verify cited sources.',
  'Use companion at AFK direction checks unless one runs, and look-back at the end of '
    + 'deep work with a summary of costs. Respect --no-nested.',
].join('\n');

export function hybridRules(env: NodeJS.ProcessEnv, session: string): string[] {
  const root = codexStateRoot(env);

  return isHybridOn(root, session) && allowsClaude(root, session) ? [RULES] : [];
}
