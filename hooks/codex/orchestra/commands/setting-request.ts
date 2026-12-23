import { existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { field, readRecord } from '../../../shared/files/read-record.ts';
import { writeRecord } from '../../../shared/files/write-record.ts';
import { parseChange } from '../../../shared/settings/parse-change.ts';
import { BUG_HUNT } from '../../../shared/settings/read-bug-hunt.ts';
import { HYBRID } from '../../../shared/settings/hybrid/read-hybrid.ts';
import { LIMIT } from '../../../shared/settings/read-limit.ts';
import { MODE } from '../../../shared/settings/read-mode.ts';
import type { Setting } from '../../../shared/settings/resolve-setting.ts';
import type { Hook } from '../../session/read-hook.ts';
import { typed } from '../../session/prompt-proof.ts';

const COMMAND = /^(?:[$/])?(?:orchestra:)?(agent-limit|switch|bug-hunt|hybrid)\s+((?:--global\s+)?(?:on|off|\d+)(?:\s+--global)?)$/;
const SKILLS: readonly (readonly [string, Setting<string | number>])[] = [
  ['agent-limit', LIMIT], ['switch', MODE], ['bug-hunt', BUG_HUNT], ['hybrid', HYBRID],
];

// The desktop skill picker sends a link to the selected installed skill.
function link(root: string, skill: string): string {
  return `[$orchestra:${ skill }](${ join(root, 'skills', skill, 'SKILL.md') }) `;
}

// A choice from the picker is written only when the skill's own setting accepts it.
function isChoice(choice: readonly string[], setting: Setting<string | number>): boolean {
  const change = parseChange(choice, setting.parse);

  return change !== undefined
    && (typeof change.choice !== 'number' || Number.isSafeInteger(change.choice));
}

export function settingRequest(hook: Hook): void {
  const { input, runtime } = hook;

  if (!typed(input)) {
    return;
  }

  const { prompt } = input;
  const selection = SKILLS.find(([name]) => prompt.startsWith(link(hook.root, name)));
  const isSelected = selection !== undefined && !/[\r\n\u2028\u2029]/.test(prompt);
  const command = isSelected
    ? `${ selection[0] } ${ prompt.slice(link(hook.root, selection[0]).length) }`
    : prompt.trim();
  const match = COMMAND.exec(command);

  if (match === null) {
    return;
  }

  const choice = match[2]?.split(/\s+/).sort() ?? [];

  if (isSelected && !isChoice(choice, selection[1])) {
    return;
  }

  writeRecord(join(runtime, 'orchestra/request.json'), {
    action: match[1], turn: field(input, 'turn_id'), choice,
  });
}

export function consumeRequest(directory: string, action: string, args: readonly string[]): void {
  const path = join(directory, 'request.json');
  const active = readRecord(join(directory, 'active.json'));
  const saved = existsSync(path) ? readRecord(path) : undefined;

  if (saved === undefined || saved.turn !== active.turn || saved.action !== action
    || JSON.stringify(saved.choice) !== JSON.stringify(args.toSorted())) {
    throw new Error(`Expected an explicit user request for orchestra:${ action } and its value`);
  }

  renameSync(path, join(directory, 'used.json'));
}
