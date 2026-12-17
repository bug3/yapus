import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  disableServers, verifyServers,
} from '../../../hooks/codex/orchestra/worker/disable-servers.ts';
import {
  availableModel, matchesProvider,
} from '../../../hooks/codex/orchestra/worker/matches-provider.ts';

const DEFAULT: unknown = JSON.parse('null');
const CATALOG = {
  data: [{ id: 'chosen', model: 'chosen', supportedReasoningEfforts: [
    { reasoningEffort: 'medium' },
  ] }],
} as const;

test('recognizes the documented default only for an observed OpenAI parent', () => {
  assert.equal(matchesProvider(DEFAULT, 'openai'), true);
  assert.equal(matchesProvider(DEFAULT, 'work'), false);
  assert.equal(matchesProvider(undefined, 'openai'), false);
  assert.equal(matchesProvider('work', 'work'), true);
  assert.equal(matchesProvider('other', 'work'), false);
  assert.equal(matchesProvider('', ''), false);
});

test('refuses unavailable models and never rounds effort to a supported tier', () => {
  assert.equal(availableModel(CATALOG, 'chosen', 'medium'), true);
  assert.equal(availableModel(CATALOG, 'other', 'medium'), false);
  assert.equal(availableModel(CATALOG, 'chosen', 'high'), false);
  assert.equal(availableModel({}, 'chosen', 'medium'), false);
});

test('disables only optional MCP servers with unambiguous names', () => {
  const list = { local: { enabled: true }, other: { enabled: false } };

  assert.deepEqual(disableServers({ mcp_servers: list }),
    ['-c', 'mcp_servers.local.enabled=false']);
  assert.equal(list.local.enabled, true);
  assert.throws(() => disableServers({ mcp_servers: { company: { required: true } } }));
  const nested = 'inner.enabled';

  assert.throws(() => disableServers({ mcp_servers: { [nested]: {} } }));
  assert.throws(() => disableServers({}));
});

test('requires an isolated thread with no live MCP capabilities before the first turn',
  async () => {
    const server = {
      runtimeStatus: 'disabled', tools: {}, resources: [], resourceTemplates: [],
    };
    const inventory = (entry: object, cursor: unknown = DEFAULT) => verifyServers({
      call(method, params) {
        assert.equal(method, 'mcpServerStatus/list');
        assert.equal(params.threadId, 'worker');

        return Promise.resolve({ data: [entry], nextCursor: cursor });
      },
    }, 'worker');

    await inventory(server);
    await assert.rejects(inventory({ ...server, runtimeStatus: 'connected' }));
    await assert.rejects(inventory({ ...server, tools: { write: {} } }));
    await assert.rejects(inventory({ ...server, resources: ['file'] }));
    await assert.rejects(inventory({ ...server, resourceTemplates: ['reference'] }));
    await assert.rejects(inventory(server, 'unread'));
  });
