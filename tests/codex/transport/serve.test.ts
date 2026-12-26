import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { spawnWithInput } from '../../../hooks/shared/spawn/spawn-with-input.ts';

const SERVER = join(import.meta.dirname, '../../../hooks/codex/orchestra/mcp/main.ts');
const PING = '{"jsonrpc":"2.0","id":1,"method":"ping"}';
const PONG = { jsonrpc: '2.0', id: 1, result: {} };

function serveLines(input: string): { replies: unknown[]; status: number | null } {
  const run = spawnWithInput(process.execPath, [SERVER], {
    input, encoding: 'utf8', timeout: 10_000,
  });
  const replies = run.stdout.split('\n').filter((line) => line !== '')
    .map((line): unknown => JSON.parse(line));

  return { replies, status: run.status };
}

test('literal Unicode separators in an MCP packet belong to its JSON string', () => {
  const id = 'a\u2028b\u2029c';
  const packet = JSON.stringify({ jsonrpc: '2.0', id, method: 'ping' });
  const served = serveLines(`${ packet }\r\n${ PING }`);

  assert.deepEqual(served.replies, [{ ...PONG, id }, PONG]);
  assert.equal(served.status, 0);
});

test('the MCP server skips blank and whitespace lines and answers a later ping', () => {
  const served = serveLines(`\n   \t\n${ PING }\n`);

  assert.deepEqual(served.replies, [PONG]);
  assert.equal(served.status, 0);
});

test('the MCP server answers a malformed line with a parse error and answers a later ping', () => {
  const served = serveLines(`{"jsonrpc":\n${ PING }\n`);

  assert.deepEqual(served.replies, [
    // eslint-disable-next-line no-restricted-syntax -- JSON-RPC answers an unread id with null.
    { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } },
    PONG,
  ]);
  assert.equal(served.status, 0);
});

test('the MCP server answers a non-object JSON line as invalid and answers a later ping', () => {
  const served = serveLines(`42\n[]\n${ PING }\n`);
  // eslint-disable-next-line no-restricted-syntax -- JSON-RPC answers an unread id with null.
  const invalid = { jsonrpc: '2.0', id: null,
    error: { code: -32600, message: 'Invalid Request' } };

  assert.deepEqual(served.replies, [invalid, invalid, PONG]);
  assert.equal(served.status, 0);
});
