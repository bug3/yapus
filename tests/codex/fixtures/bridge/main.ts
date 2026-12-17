import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const HOME = process.env.HOME ?? '';
const input = createInterface({ input: process.stdin });

for await (const line of input) {
  const request: unknown = JSON.parse(line);
  const response: Record<string, unknown> = {};

  if (typeof request !== 'object' || request === null || !('id' in request)
      || !('method' in request) || !('params' in request)) {
    continue;
  }

  if (request.method === 'initialize') {
    response.protocolVersion = '2025-06-18';
    response.capabilities = { tools: {} };
    response.serverInfo = { name: 'labtool', version: '1.0.0' };
  }

  if (request.method === 'tools/list') {
    response.tools = [{ name: 'probe', description: 'probe',
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      inputSchema: { type: 'object' } }];
  }

  if (request.method === 'tools/call') {
    appendFileSync(join(HOME, 'bridge'), `${ JSON.stringify(request.params) }\n`);
    response.content = [{ type: 'text', text: 'fixture-mcp' }];
  }

  const reply = { jsonrpc: '2.0', id: request.id, result: response };

  process.stdout.write(`${ JSON.stringify(reply) }\n`);
}
