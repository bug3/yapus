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

test('passes a reading tool whose name holds a money word', () => {
  assert.equal(getMcpSkip('mcp__shop__get_order'), undefined);
});

test('skips a tool that creates an order as money', () => {
  assert.deepEqual(getMcpSkip('mcp__shop__create_order'), MONEY);
});

test('passes a tool that lists payments', () => {
  assert.equal(getMcpSkip('mcp__bank__list_payments'), undefined);
});

test('skips a tool that refunds a payment as money', () => {
  assert.deepEqual(getMcpSkip('mcp__bank__refund_payment'), MONEY);
});

test('passes a tool that searches subscriptions', () => {
  assert.equal(getMcpSkip('mcp__billing__search_subscriptions'), undefined);
});

test('skips a tool whose action word is a money word as money', () => {
  assert.deepEqual(getMcpSkip('mcp__billing__pay_invoice'), MONEY);
});

test('skips a tool named by one money word as money', () => {
  assert.deepEqual(getMcpSkip('mcp__shop__checkout'), MONEY);
});

test('skips a writing tool of a server with a money word as money', () => {
  assert.deepEqual(getMcpSkip('mcp__payment__send_invoice'), MONEY);
});

test('passes a reading tool of a server with a money word', () => {
  assert.equal(getMcpSkip('mcp__payment__list_invoices'), undefined);
});

test('skips a reading tool that also deletes as others', () => {
  assert.deepEqual(getMcpSkip('mcp__mail__fetch_and_delete_messages'), OTHERS);
});

test('passes a tool that only fetches', () => {
  assert.equal(getMcpSkip('mcp__mail__fetch_messages'), undefined);
});

test('skips a reading tool that also creates an order as money', () => {
  assert.deepEqual(getMcpSkip('mcp__shop__get_or_create_order'), MONEY);
});

test('skips a reading tool that also pays as money', () => {
  assert.deepEqual(getMcpSkip('mcp__billing__get_and_pay_invoice'), MONEY);
});

test('judges every segment after the server, not the last one alone', () => {
  assert.deepEqual(getMcpSkip('mcp__store__list__delete_all'), OTHERS);
});

test('passes a reading tool whose name holds more segments', () => {
  assert.equal(getMcpSkip('mcp__store__list__all_items'), undefined);
});

test('reads a write word in the server name as no write word', () => {
  assert.equal(getMcpSkip('mcp__deploy__list_releases'), undefined);
});

test('passes a reading tool whose noun is also a write verb', () => {
  assert.equal(getMcpSkip('mcp__forge__get_merge_request'), undefined);
});

test('skips a tool whose action is that write verb as others', () => {
  assert.deepEqual(getMcpSkip('mcp__forge__merge_request'), OTHERS);
});

test('passes a reading tool of a workflow run', () => {
  assert.equal(getMcpSkip('mcp__ci__get_workflow_run'), undefined);
});

test('skips a reading tool that then runs a workflow as others', () => {
  assert.deepEqual(getMcpSkip('mcp__ci__get_then_run_workflow'), OTHERS);
});

test('passes a reading tool of a post', () => {
  assert.equal(getMcpSkip('mcp__blog__get_post'), undefined);
});

test('skips a tool that posts as others', () => {
  assert.deepEqual(getMcpSkip('mcp__blog__post_comment'), OTHERS);
});

test('skips a reading tool that also purges as others', () => {
  assert.deepEqual(getMcpSkip('mcp__cdn__get_and_purge_cache'), OTHERS);
});

test('passes a reading tool of a purge', () => {
  assert.equal(getMcpSkip('mcp__cdn__get_purge_status'), undefined);
});

test('skips a reading tool that also wipes as others', () => {
  assert.deepEqual(getMcpSkip('mcp__cache__get_and_wipe_all'), OTHERS);
});

test('skips a reading tool that then destroys as others', () => {
  assert.deepEqual(getMcpSkip('mcp__cloud__fetch_then_destroy_bucket'), OTHERS);
});

test('skips a tool that lists or clears as others', () => {
  assert.deepEqual(getMcpSkip('mcp__cache__list_or_clear_cache'), OTHERS);
});

test('skips a later segment that starts with a write verb as others', () => {
  assert.deepEqual(getMcpSkip('mcp__store__list__reset_items'), OTHERS);
});

test('skips a query tool as others', () => {
  assert.deepEqual(getMcpSkip('mcp__database__query'), OTHERS);
});

test('passes a tool that describes a table', () => {
  assert.equal(getMcpSkip('mcp__database__describe_table'), undefined);
});

test('takes a word that only starts with a read word as no read word', () => {
  assert.deepEqual(getMcpSkip('mcp__radio__listen_start'), OTHERS);
});

test('takes a word that only holds a money word as no money word', () => {
  assert.deepEqual(getMcpSkip('mcp__layout__set_display_border'), OTHERS);
});

test('passes a tool that is no MCP tool', () => {
  assert.equal(getMcpSkip('Write'), undefined);
});
