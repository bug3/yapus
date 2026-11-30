import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getMcpSkip,
} from '../../../../../../../hooks/claude/delegator/afk/guard/tools/get-mcp-skip.ts';
import {
  toolReasons,
} from '../../../../../../../hooks/claude/delegator/afk/guard/tools/tool-reasons.ts';

const OTHERS = { guard: 'others', cause: toolReasons.mcp.others } as const;
const MONEY = { guard: 'money', cause: toolReasons.mcp.money } as const;

test('skips a tool that writes as others', () => {
  assert.deepEqual(getMcpSkip('mcp__tracker__create_issue'), OTHERS);
});

test('skips a tool with a money word as money', () => {
  assert.deepEqual(getMcpSkip('mcp__shop__purchase_item'), MONEY);
});

test('passes a tool whose first word reads', () => {
  assert.equal(getMcpSkip('mcp__shop__list_items'), undefined);
});

test('reads the words of a camel-case tool name', () => {
  assert.equal(getMcpSkip('mcp__tracker__getIssue'), undefined);
});

test('skips a camel-case tool that writes as others', () => {
  assert.deepEqual(getMcpSkip('mcp__tracker__createIssue'), OTHERS);
});

test('skips a reading tool with a money word as money', () => {
  assert.deepEqual(getMcpSkip('mcp__shop__get_order'), MONEY);
});

test('skips a tool of a server with a money word as money', () => {
  assert.deepEqual(getMcpSkip('mcp__payment__list_invoices'), MONEY);
});

test('takes a word that only starts with a read word as no read word', () => {
  assert.deepEqual(getMcpSkip('mcp__radio__listen_start'), OTHERS);
});

test('takes a word that only holds a money word as no money word', () => {
  assert.equal(getMcpSkip('mcp__layout__get_display_border'), undefined);
});

test('passes a tool that is no MCP tool', () => {
  assert.equal(getMcpSkip('Write'), undefined);
});
