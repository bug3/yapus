import { admitLaunch } from '../../../shared/gates/launch/admit-launch.ts';
import { getCodexOffReason, getRefusal } from './get-refusal.ts';
import { recordAgentRow } from '../../record-agent-row.ts';
import { type Launch, parseLaunch } from '../../../shared/gates/launch/parse-launch.ts';
import { toAgentType } from '../../../shared/to-agent-type.ts';
import { isHybridOn } from '../../../../shared/settings/hybrid/is-hybrid-on.ts';
import { readMode } from '../../../../shared/settings/read-mode.ts';
import {
  NO_STATE_DIRECTORY,
  SET_STATE_DIRECTORY,
} from '../../../../shared/state/resolve-state-directory.ts';

export interface Input {
  readonly stdinText: string;
  // The state directory taken from CLAUDE_PLUGIN_DATA.
  readonly dataDir: string | undefined;
  readonly time: string;
}

export type Verdict =
  | { readonly kind: 'allow' }
  | { readonly kind: 'deny'; readonly detail: string };

// Whether the Agent call in stdin may launch: it keeps the roster's rules
// and fits the session's budget. Every judged launch is logged; one that
// cannot be judged is denied.
export function getVerdict(input: Input): Verdict {
  if (input.dataDir === undefined || input.dataDir === '') {
    return {
      kind: 'deny',
      detail: `${ NO_STATE_DIRECTORY }; ${ SET_STATE_DIRECTORY }`,
    };
  }

  const parsed = parseLaunch(input.stdinText);

  if (parsed.kind === 'failure') {
    return { kind: 'deny', detail: `${ parsed.reason }; the launch is blocked` };
  }

  const { launch } = parsed;
  const reason = getReason(input.dataDir, launch);

  recordAgentRow(input.dataDir, {
    time: input.time,
    hook: 'launch',
    sessionId: launch.sessionId,
    subject: launch.subagentType,
    allowed: reason === undefined,
    reason: reason ?? '',
    description: launch.description,
    toolUseId: launch.toolUseId,
    promptId: launch.promptId,
    model: launch.model,
    effort: launch.effort,
    callerId: launch.caller?.agentId,
  });

  return reason === undefined ? { kind: 'allow' } : { kind: 'deny', detail: reason };
}

// In off only the courier is refused. Other launches spend no budget.
function getReason(dataDir: string, launch: Launch): string | undefined {
  if (launch.subagentType === toAgentType('codex')) {
    return isHybridOn(dataDir, launch.sessionId)
      ? getRefusal(launch) ?? admitLaunch(dataDir, launch)
      : getCodexOffReason(dataDir, launch.sessionId);
  }

  const mode = readMode(dataDir, launch.sessionId);

  if (mode.kind === 'invalid') {
    return `${ mode.path } holds no mode; the person writes on or off there`;
  }

  if (mode.value === 'off') {
    return undefined;
  }

  return getRefusal(launch) ?? admitLaunch(dataDir, launch);
}
