import { parseChange } from '../../../shared/settings/parse-change.ts';
import { BUG_HUNT } from '../../../shared/settings/read-bug-hunt.ts';
import { HYBRID } from '../../../shared/settings/hybrid/read-hybrid.ts';
import { LIMIT } from '../../../shared/settings/read-limit.ts';
import { MODE } from '../../../shared/settings/read-mode.ts';
import { type Setting, resolveSetting } from '../../../shared/settings/resolve-setting.ts';
import { writeSetting } from '../../../shared/settings/write-setting.ts';
import type { Target } from '../../../shared/settings/get-target.ts';

export function setOption(target: Target, name: string, args: readonly string[]): string {
  const setting = getSetting(name);
  const change = parseChange(args, setting.parse);

  if (change === undefined || (typeof change.choice === 'number'
    && !Number.isSafeInteger(change.choice))) {
    throw new Error(`Invalid ${ name } choice. Give one value and optionally --global`);
  }

  const path = writeSetting(target, setting, change);
  const actual = resolveSetting(target.dataDir, target.sessionId, setting);

  return JSON.stringify({ path, actual });
}

function getSetting(name: string): Setting<string | number> {
  if (name === 'switch') {
    return MODE;
  }

  if (name === 'agent-limit') {
    return LIMIT;
  }

  if (name === 'bug-hunt') {
    return BUG_HUNT;
  }

  if (name === 'hybrid') {
    return HYBRID;
  }

  throw new Error('Expected switch, agent-limit, bug-hunt or hybrid');
}
