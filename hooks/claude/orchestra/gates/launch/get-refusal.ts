import { ROSTER, toAgentType } from '../../../shared/to-agent-type.ts';
import type { Launch } from '../../../shared/gates/launch/parse-launch.ts';
import { readMode } from '../../../../shared/settings/read-mode.ts';

const HYBRID_OFF = 'the hybrid mode is off in this session; the person turns it on with '
  + '/orchestra:hybrid on';
const ORCHESTRA_OFF = 'orchestra is off in this session, and the hybrid mode with it; the person '
  + 'turns them on with /orchestra:switch on and /orchestra:hybrid on';

// The Claude Code agent types that stand in for an agent type of the roster.
export const STAND_INS: readonly string[] = [
  'claude', 'Explore', 'general-purpose', 'Plan',
];

// Neither a workflow-only agent nor an opt-in agent is a general substitute.
const OFFERED_TYPES: readonly string[] = ROSTER
  .filter((name) => name !== 'research-writer' && name !== 'codex')
  .map((name) => toAgentType(name));
const DEPTH_TAG = /^\[(quick|standard|deep)\] /;
const FINISHER = toAgentType('finisher');
const REVIEWER = toAgentType('diff-reviewer');

// Why no Codex runs in a session isHybridOn answers no for, with the switches
// to turn on; the hybrid one when the mode cannot be read.
export function getCodexOffReason(dataDir: string, sessionId: string): string {
  try {
    const mode = readMode(dataDir, sessionId);

    return mode.kind === 'value' && mode.value === 'off' ? ORCHESTRA_OFF : HYBRID_OFF;
  } catch {
    return HYBRID_OFF;
  }
}

// Why the launch breaks the roster's rules, or undefined when it keeps them.
export function getRefusal(launch: Launch): string | undefined {
  // The one nested launch the roster admits: a finisher has its own diff reviewed.
  const isFinisherReview = launch.caller?.agentType === FINISHER
    && launch.subagentType === REVIEWER;

  if (launch.caller !== undefined && !isFinisherReview) {
    return 'a subagent launches no subagent; return the work to your launcher';
  }

  if (STAND_INS.includes(launch.subagentType)) {
    const offered = OFFERED_TYPES.join(', ');

    return `${ launch.subagentType } stands in for the roster; launch one of ${ offered }`;
  }

  const depth = DEPTH_TAG.exec(launch.description)?.[1];

  if (depth === undefined) {
    return 'start the description with the depth in brackets: [quick], [standard] or [deep]';
  }

  if (launch.subagentType === FINISHER && depth !== 'deep') {
    return 'a finisher takes a slice of deep work; start the description with [deep]';
  }

  if (depth === 'quick') {
    return 'a quick task launches no subagent; do it in this session, or raise the depth';
  }

  return undefined;
}
