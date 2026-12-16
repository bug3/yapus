import { isRecord } from '../../../shared/is-record.ts';
import type { Server } from '../../transport/open-server.ts';

// A blank mcp_servers table merges with the profile. Disable each named
// registration in the child process before opening its thread.
export function disableServers(config: unknown): string[] {
  if (!isRecord(config) || !isRecord(config.mcp_servers)) {
    throw new Error('Cannot verify the MCP configuration for a worker');
  }

  return Object.entries(config.mcp_servers).flatMap(([name, server]) => {
    if (!isRecord(server) || !/^[a-zA-Z0-9_-]+$/.test(name) || server.required === true) {
      throw new Error('Cannot isolate a required or unsupported MCP registration');
    }

    return server.enabled === false ? [] : ['-c', `mcp_servers.${ name }.enabled=false`];
  });
}

// Check the effective thread inventory before sending source text or starting a turn.
export async function verifyServers(
  server: Pick<Server, 'call'>,
  threadId: string,
): Promise<void> {
  const page = await server.call('mcpServerStatus/list', { threadId, limit: 100 });

  if (page.nextCursor !== null || !Array.isArray(page.data)
    || !page.data.every((entry: unknown) => isRecord(entry) && entry.runtimeStatus === 'disabled'
      && isRecord(entry.tools) && Object.keys(entry.tools).length === 0
      && Array.isArray(entry.resources) && entry.resources.length === 0
      && Array.isArray(entry.resourceTemplates) && entry.resourceTemplates.length === 0)) {
    throw new Error('MCP isolation could not be confirmed for this worker');
  }
}
