import { join } from 'node:path';
import { field, type Fields, readRecord } from '../../../../shared/files/read-record.ts';
import { isRecord } from '../../../../shared/is-record.ts';
import { isSafeId } from '../../../../shared/is-safe-id.ts';
import type { Hook } from '../../../session/read-hook.ts';
import { isActive } from '../../../session/run-hook.ts';
import { openServer } from '../../../transport/open-server.ts';

const REQUIRED: readonly string[] = [
  'sessionStart', 'userPromptSubmit', 'preToolUse', 'permissionRequest', 'stop',
];
const MARKET = '@yapus';
const REFUSAL = '$autonomia:afk does not start. Install and review the hooks for ';

// A SessionStart stamp does not attest to the other handlers. Ask Codex
// about each required owner and reject an unreadable or partial listing.
export async function checkHooks(hook: Hook): Promise<string | undefined> {
  const cwd = field(hook.input, 'cwd');

  try {
    const { dependencies } = readRecord(join(hook.root, 'start.json'));

    if (!Array.isArray(dependencies) || !dependencies.every(isSafeId)
      || !hook.dependencies.every((owner) => dependencies.includes(owner))) {
      return `${ REFUSAL }Yapus. Check the Autonomia installation and restart the session.`;
    }

    const missing = dependencies.filter((name) => !isActive(hook.runtime, name, hook.initial));

    if (missing.length > 0) {
      return `Yapus autonomia needs ${ missing.join(', ') }. Install autonomia with its `
        + 'dependencies, review the hooks and restart the session.';
    }

    const server = await openServer({ cli: 'codex', cwd, env: hook.env });

    try {
      const reply = await server.call('hooks/list', { cwds: [cwd] });

      return reviewRefusal({ ...hook, dependencies }, reply);
    } finally {
      server.close();
      await server.stopped;
    }
  } catch {
    return `${ REFUSAL }Yapus. Codex could not list the hooks. Restart the session.`;
  }
}

function reviewRefusal(hook: Hook, reply: Fields): string | undefined {
  const { data } = reply;
  const rows = Array.isArray(data) ? data.filter(isRecord).flatMap((group) =>
    Array.isArray(group.hooks) ? group.hooks.filter(isRecord) : []) : [];

  const installed = rows.flatMap(({ pluginId }) =>
    typeof pluginId === 'string' && pluginId.endsWith(MARKET)
      ? [pluginId.slice(0, -MARKET.length)] : []);

  for (const owner of new Set([...hook.dependencies, hook.plugin, ...installed])) {
    const handlers = rows.filter((row) => row.pluginId === owner + MARKET);
    const pending = handlers.find((row) => row.enabled !== true || row.trustStatus !== 'trusted');
    const required = owner === hook.plugin ? REQUIRED : ['sessionStart'];
    const missing = owner === hook.plugin || hook.dependencies.includes(owner)
      ? required.find((event) => !handlers.some((row) => row.eventName === event)) : undefined;

    if (pending !== undefined || missing !== undefined) {
      const event = typeof pending?.eventName === 'string' ? pending.eventName : missing;

      return `${ REFUSAL + owner } (${ event ?? 'unknown event' }) and restart.`;
    }
  }

  return undefined;
}
