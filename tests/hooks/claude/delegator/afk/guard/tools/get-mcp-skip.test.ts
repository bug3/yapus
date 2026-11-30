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

test('skips a tool that searches and replaces as others', () => {
  assert.deepEqual(getMcpSkip('mcp__editor__search_replace'), OTHERS);
});

test('skips a tool that finds and replaces as others', () => {
  assert.deepEqual(getMcpSkip('mcp__editor__find_replace'), OTHERS);
});

test('passes a tool that only finds', () => {
  assert.equal(getMcpSkip('mcp__editor__find_text'), undefined);
});

test('skips a reading tool with a verb word after its first word as others', () => {
  assert.deepEqual(getMcpSkip('mcp__audit__get_delete_log'), OTHERS);
});

test('passes a reading tool of a log', () => {
  assert.equal(getMcpSkip('mcp__audit__get_access_log'), undefined);
});

test('skips a reading tool that also orders as money', () => {
  assert.deepEqual(getMcpSkip('mcp__food__get_and_order_pizza'), MONEY);
});

test('takes create after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_create_items'), OTHERS);
});

test('takes delete after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_delete_items'), OTHERS);
});

test('takes remove after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_remove_items'), OTHERS);
});

test('takes update after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_update_items'), OTHERS);
});

test('takes write after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_write_items'), OTHERS);
});

test('takes send after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_send_items'), OTHERS);
});

test('takes replace after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_replace_items'), OTHERS);
});

test('takes destroy after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_destroy_items'), OTHERS);
});

test('takes purge after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_purge_items'), OTHERS);
});

test('takes wipe after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_wipe_items'), OTHERS);
});

test('takes drop after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_drop_items'), OTHERS);
});

test('takes truncate after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_truncate_items'), OTHERS);
});

test('takes execute after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_execute_items'), OTHERS);
});

test('takes exec after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_exec_items'), OTHERS);
});

test('takes insert after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_insert_items'), OTHERS);
});

test('takes upsert after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_upsert_items'), OTHERS);
});

test('takes modify after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_modify_items'), OTHERS);
});

test('takes rename after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_rename_items'), OTHERS);
});

test('takes upload after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_upload_items'), OTHERS);
});

test('takes publish after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_publish_items'), OTHERS);
});

test('takes deploy after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_deploy_items'), OTHERS);
});

test('takes cancel after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_cancel_items'), OTHERS);
});

test('takes submit after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_submit_items'), OTHERS);
});

test('takes transfer after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_transfer_items'), OTHERS);
});

test('takes invoke after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_invoke_items'), OTHERS);
});

test('takes trigger after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_trigger_items'), OTHERS);
});

test('takes grant after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_grant_items'), OTHERS);
});

test('takes revoke after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_revoke_items'), OTHERS);
});

test('takes invite after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_invite_items'), OTHERS);
});

test('takes approve after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_approve_items'), OTHERS);
});

test('takes reject after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_reject_items'), OTHERS);
});

test('takes pay after a read verb as a write that spends money', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_pay_items'), MONEY);
});

test('takes buy after a read verb as a write that spends money', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_buy_items'), MONEY);
});

test('takes purchase after a read verb as a write that spends money', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_purchase_items'), MONEY);
});

test('takes checkout after a read verb as a write that spends money', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_checkout_items'), MONEY);
});

test('takes subscribe after a read verb as a write that spends money', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_subscribe_items'), MONEY);
});

test('takes refund after a read verb as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_refund_items'), OTHERS);
});

test('takes merge after a joining word as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_and_merge_items'), OTHERS);
});

test('takes merge after a read verb alone as a noun', () => {
  assert.equal(getMcpSkip('mcp__store__get_merge_items'), undefined);
});

test('takes run after a joining word as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_and_run_items'), OTHERS);
});

test('takes run after a read verb alone as a noun', () => {
  assert.equal(getMcpSkip('mcp__store__get_run_items'), undefined);
});

test('takes post after a joining word as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_and_post_items'), OTHERS);
});

test('takes post after a read verb alone as a noun', () => {
  assert.equal(getMcpSkip('mcp__store__get_post_items'), undefined);
});

test('takes push after a joining word as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_and_push_items'), OTHERS);
});

test('takes push after a read verb alone as a noun', () => {
  assert.equal(getMcpSkip('mcp__store__get_push_items'), undefined);
});

test('takes order after a joining word as a write that spends money', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_and_order_items'), MONEY);
});

test('takes order after a read verb alone as a noun', () => {
  assert.equal(getMcpSkip('mcp__store__get_order_items'), undefined);
});

test('takes set after a joining word as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_and_set_items'), OTHERS);
});

test('takes set after a read verb alone as a noun', () => {
  assert.equal(getMcpSkip('mcp__store__get_set_items'), undefined);
});

test('takes add after a joining word as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_and_add_items'), OTHERS);
});

test('takes add after a read verb alone as a noun', () => {
  assert.equal(getMcpSkip('mcp__store__get_add_items'), undefined);
});

test('takes put after a joining word as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_and_put_items'), OTHERS);
});

test('takes put after a read verb alone as a noun', () => {
  assert.equal(getMcpSkip('mcp__store__get_put_items'), undefined);
});

test('takes patch after a joining word as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_and_patch_items'), OTHERS);
});

test('takes patch after a read verb alone as a noun', () => {
  assert.equal(getMcpSkip('mcp__store__get_patch_items'), undefined);
});

test('takes move after a joining word as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_and_move_items'), OTHERS);
});

test('takes move after a read verb alone as a noun', () => {
  assert.equal(getMcpSkip('mcp__store__get_move_items'), undefined);
});

test('takes edit after a joining word as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_and_edit_items'), OTHERS);
});

test('takes edit after a read verb alone as a noun', () => {
  assert.equal(getMcpSkip('mcp__store__get_edit_items'), undefined);
});

test('takes reset after a joining word as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_and_reset_items'), OTHERS);
});

test('takes reset after a read verb alone as a noun', () => {
  assert.equal(getMcpSkip('mcp__store__get_reset_items'), undefined);
});

test('takes clear after a joining word as a write', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_and_clear_items'), OTHERS);
});

test('takes clear after a read verb alone as a noun', () => {
  assert.equal(getMcpSkip('mcp__store__get_clear_items'), undefined);
});

test('takes charge after a joining word as a write that spends money', () => {
  assert.deepEqual(getMcpSkip('mcp__store__get_and_charge_items'), MONEY);
});

test('takes charge after a read verb alone as a noun', () => {
  assert.equal(getMcpSkip('mcp__store__get_charge_items'), undefined);
});
