import { field, type Fields } from '../../../../shared/files/read-record.ts';
import { isRecord } from '../../../../shared/is-record.ts';
import type { Hook } from '../../../session/read-hook.ts';
import { openServer } from '../../../transport/open-server.ts';

const REQUIRED: readonly string[] = [
  'sessionStart', 'userPromptSubmit', 'preToolUse', 'permissionRequest', 'stop',
];
const REFUSAL = '$autonomia:afk does not start. Install and review the hooks for ';

// A SessionStart stamp does not attest to the other handlers. Ask Codex
// about each required owner and reject an unreadable or partial listing.
export async function checkHooks(hook: Hook): Promise<string | undefined> {
  const cwd = field(hook.input, 'cwd');

  try {
    const server = await openServer({ cli: 'codex', cwd, env: hook.env });

    try {
      const reply = await server.call('hooks/list', { cwds: [cwd] });

      return reviewRefusal(hook, reply);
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

  for (const owner of [...hook.dependencies, hook.plugin]) {
    const handlers = rows.filter((row) => row.pluginId === `${ owner }@yapus`);
    const pending = handlers.find((row) => row.enabled !== true || row.trustStatus !== 'trusted');
    const required = owner === hook.plugin ? REQUIRED : ['sessionStart'];
    const missing = required.find((event) => !handlers.some((row) => row.eventName === event));

    if (pending !== undefined || missing !== undefined) {
      const event = typeof pending?.eventName === 'string' ? pending.eventName : missing;

      return `${ REFUSAL + owner } (${ event ?? 'unknown event' }) and restart.`;
    }
  }

  return undefined;
}
