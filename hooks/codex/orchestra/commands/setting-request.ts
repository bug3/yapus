import { existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { field, readRecord } from '../../../shared/files/read-record.ts';
import { writeRecord } from '../../../shared/files/write-record.ts';
import { parseChange } from '../../../shared/settings/parse-change.ts';
import { LIMIT } from '../../../shared/settings/read-limit.ts';
import type { Hook } from '../../session/read-hook.ts';
import { typed } from '../../session/prompt-proof.ts';

const COMMAND = /^(?:[$/])?(?:orchestra:)?(agent-limit|switch|bug-hunt)\s+((?:--global\s+)?(?:on|off|\d+)(?:\s+--global)?)$/;

export function settingRequest(hook: Hook): void {
  const { input, runtime } = hook;

  if (!typed(input)) {
    return;
  }

  // The desktop skill picker sends a link to the selected installed skill.
  const path = join(hook.root, 'skills/agent-limit/SKILL.md');
  const link = `[$orchestra:agent-limit](${ path }) `;
  const { prompt } = input;
  const isSelected = prompt.startsWith(link) && !/[\r\n\u2028\u2029]/.test(prompt);
  const command = isSelected ? `agent-limit ${ prompt.slice(link.length) }` : prompt.trim();
  const match = COMMAND.exec(command);

  if (match === null) {
    return;
  }

  const choice = match[2]?.split(/\s+/).sort() ?? [];

  if (isSelected && !Number.isSafeInteger(parseChange(choice, LIMIT.parse)?.choice)) {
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
