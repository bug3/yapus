import { isRecord } from '../../../hooks/shared/is-record.ts';
import type { Fields } from '../../../hooks/shared/files/read-record.ts';
import { openServer } from '../../../hooks/codex/transport/open-server.ts';
import type { Lab } from './make-lab.ts';

interface Surface {
  readonly hooks: number;
  readonly owners: string[];
  readonly skills: string[];
  // The seconds each owner's events get, by the owner and the event's name.
  readonly timeouts: Readonly<Record<string, Fields>>;
  readonly trust: string[];
  readonly errors: string[];
  readonly warnings: string[];
}

export async function installedSurface(lab: Lab): Promise<Surface> {
  const server = await openServer(lab);

  try {
    const args = { cwds: [lab.cwd] };
    const hooks = await server.call('hooks/list', args);
    const skills = await server.call('skills/list', { ...args, forceReload: true });
    const handlers = rows(hooks, 'hooks');
    const owners = [...new Set(handlers.map((entry) => String(entry.pluginId)))].sort();
    const names = rows(skills, 'skills').map((entry) => String(entry.name)).sort();

    return {
      hooks: handlers.length, owners,
      timeouts: Object.fromEntries(owners.map((owner) => [owner, Object.fromEntries(handlers
        .filter((entry) => entry.pluginId === owner)
        .map((entry) => [String(entry.eventName), entry.timeoutSec]))])),
      skills: names, trust: [...new Set(handlers.map((entry) => String(entry.trustStatus)))],
      errors: [...collect(hooks, 'errors'), ...collect(skills, 'errors')],
      warnings: collect(hooks, 'warnings'),
    };
  } finally {
    server.close();
    await server.stopped;
  }
}

function collect(reply: Fields, key: string): string[] {
  const { data } = reply;

  if (!Array.isArray(data)) {
    throw new Error('Missing discovery data');
  }

  return data.filter(isRecord).flatMap((entry) => {
    const items = entry[key];

    return Array.isArray(items) ? items.map(String) : [];
  });
}

function rows(reply: Fields, key: string): Fields[] {
  const { data } = reply;

  if (!Array.isArray(data)) {
    throw new Error('Missing discovery data');
  }

  return data.filter(isRecord).flatMap((entry) => {
    const items = entry[key];

    return Array.isArray(items) ? items.filter(isRecord) : [];
  }).filter((entry) => String(entry.pluginId).endsWith('@yapus') && entry.enabled === true);
}
