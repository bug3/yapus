import type { Target } from '../../../../shared/settings/get-target.ts';
import type { SettingChange } from '../../../../shared/settings/parse-change.ts';
import {
  describeInvalidHybrid, HYBRID, type Hybrid, tryReadHybrid,
} from '../../../../shared/settings/hybrid/read-hybrid.ts';
import { tryReadBugHunt } from '../../../../shared/settings/read-bug-hunt.ts';
import { readMode } from '../../../../shared/settings/read-mode.ts';
import { writeSetting } from '../../../../shared/settings/write-setting.ts';
import { readCodex } from '../../codex/account/read-codex.ts';
import { formatRules } from '../format-rules.ts';
import { getCounts } from './get-counts.ts';

const MODE_OFF = '; orchestra is off in this session, so the mode does not run';
const SENT = 'What Codex is given and what it opens go to OpenAI.\n';
const HUNT_OFF = 'The bug hunt is off; /orchestra:bug-hunt on has one Opus and one Codex read '
  + 'a plan\'s whole change.\n';
const BLOCKED = 'The mode waits for Codex: turn it on again once Codex is back.\n';

export type Applied =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'failure'; readonly detail: string };

// Writes a change before checking Codex. Reports the switch in force, even
// after a global write a session file overrides, and Codex's state for on
// and for a query. An unreadable switch is a failure; a failed write throws.
export async function applyHybrid(
  target: Target,
  change: SettingChange<Hybrid> | undefined,
  env: NodeJS.ProcessEnv,
): Promise<Applied> {
  const { dataDir, sessionId } = target;
  const path = change === undefined ? undefined : writeSetting(target, HYBRID, change);
  const inForce = tryReadHybrid(dataDir, sessionId);

  if (inForce.kind === 'unreadable') {
    return { kind: 'failure', detail: inForce.detail };
  }

  const prefix = path === undefined ? '' : `wrote ${ path }; `;

  if (inForce.kind === 'invalid') {
    return { kind: 'text', text: `${ prefix }${ describeInvalidHybrid(inForce.path) }\n` };
  }

  const label = path === undefined ? 'hybrid: ' : "this session's hybrid mode is ";
  const mode = readMode(dataDir, sessionId);
  const isOrchestraOn = mode.kind === 'value' && mode.value === 'on';
  const note = isOrchestraOn ? '' : MODE_OFF;
  const first = `${ prefix }${ label }${ inForce.value } (${ inForce.source })${ note }\n`;

  if (change?.choice === 'off') {
    return { kind: 'text', text: first };
  }

  const codex = await readCodex(env);
  const text = `${ first }${ codex.line }\n`;

  if (change === undefined) {
    return { kind: 'text', text: text + getCounts(dataDir) };
  }

  if (codex.kind === 'blocked') {
    return { kind: 'text', text: text + BLOCKED + SENT };
  }

  const hunt = tryReadBugHunt(dataDir, sessionId);
  const isOn = inForce.value === 'on';
  const hint = isOn && hunt.kind === 'value' && hunt.value === 'off' ? HUNT_OFF : '';
  const rules = isOn && isOrchestraOn ? `\n${ formatRules(target) }` : '';

  return { kind: 'text', text: text + SENT + hint + rules };
}
