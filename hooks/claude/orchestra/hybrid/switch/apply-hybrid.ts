import type { Target } from '../../../../shared/settings/get-target.ts';
import type { SettingChange } from '../../../../shared/settings/parse-change.ts';
import {
  describeInvalidHybrid, HYBRID, type Hybrid, tryReadHybrid,
} from '../../../../shared/settings/hybrid/read-hybrid.ts';
import { readMode } from '../../../../shared/settings/read-mode.ts';
import { writeSetting } from '../../../../shared/settings/write-setting.ts';
import { readCodex } from '../../codex/account/read-codex.ts';

const MODE_OFF = '; orchestra is off in this session, so the mode does not run';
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
  const note = mode.kind === 'value' && mode.value === 'on' ? '' : MODE_OFF;
  const first = `${ prefix }${ label }${ inForce.value } (${ inForce.source })${ note }\n`;

  if (change?.choice === 'off') {
    return { kind: 'text', text: first };
  }

  const codex = await readCodex(env);
  const warning = change !== undefined && codex.kind === 'blocked' ? BLOCKED : '';

  return { kind: 'text', text: `${ first }${ codex.line }\n${ warning }` };
}
