import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CRASHES } from '../../../../hooks/claude/autonomia/afk/stop/count-crashed-stops.ts';
import { LAST_STOP } from '../../../../hooks/claude/autonomia/afk/stop/count-unchanged-stops.ts';
import { FALLBACKS } from '../../../../hooks/claude/autonomia/afk/stop/get-stop-answer.ts';
import { HEADS } from '../../../../hooks/claude/autonomia/afk/stop/active/mark-head-given.ts';
import { FAILURES } from '../../../../hooks/claude/autonomia/afk/wake/count-stop-failures.ts';
import { HANDOVERS } from '../../../../hooks/claude/orchestra/memory/handover/record-handed.ts';
import { AGENTS } from '../../../../hooks/claude/orchestra/record-agent-row.ts';
import {
  ACTIVE_MARKER,
  LIMIT_RECORD,
  PROMPT,
  RUN_INDEX,
  STATE,
} from '../../../../hooks/claude/shared/afk/state/get-run-state-path.ts';
import {
  SESSION_RECORD,
} from '../../../../hooks/claude/shared/decisions/store/get-session-record-path.ts';
import { RUN_SESSION } from '../../../../hooks/claude/shared/afk/state/read-run-link.ts';
import { LAUNCHES } from '../../../../hooks/claude/shared/gates/launch/admit-launch.ts';
import { HANDOFF } from '../../../../hooks/claude/shared/gates/launch/inherited-budget.ts';
import { ROLES } from '../../../../hooks/codex/orchestra/roles/select-worker.ts';
import { BUG_HUNT } from '../../../../hooks/shared/settings/read-bug-hunt.ts';
import { HYBRID } from '../../../../hooks/shared/settings/hybrid/read-hybrid.ts';
import { LIMIT } from '../../../../hooks/shared/settings/read-limit.ts';
import { MODE } from '../../../../hooks/shared/settings/read-mode.ts';
import type { Leaf } from '../../../../hooks/shared/settings/resolve-setting.ts';

// Every setting and state leaf a program passes to getSettingPath. LIMIT is
// also the one autonomia's run start writes, and ROLES the one Codex's worker
// selection reads.
const LEAVES: readonly Leaf[] = [
  MODE, LIMIT, BUG_HUNT, HYBRID, AGENTS, HANDOVERS, LAUNCHES, ROLES,
  STATE, PROMPT, LIMIT_RECORD, ACTIVE_MARKER, RUN_INDEX, RUN_SESSION,
  HEADS, CRASHES, LAST_STOP, FALLBACKS, FAILURES,
  SESSION_RECORD, HANDOFF,
];

test('names the plugin that owns each setting and state leaf', () => {
  assert.deepEqual(LEAVES.map(({ plugin, name }) => `${ plugin } ${ name }`), [
    'orchestra mode',
    'orchestra launch-limit',
    'orchestra bug-hunt',
    'orchestra hybrid',
    'orchestra agents.jsonl',
    'orchestra handovers',
    'orchestra launches',
    'orchestra codex-roles.json',
    'autonomia afk.json',
    'autonomia afk-prompt.json',
    'autonomia afk-launch-limit.json',
    'autonomia afk-active',
    'autonomia afk-runs.jsonl',
    'autonomia afk-session.json',
    'autonomia afk-stop-heads.json',
    'autonomia afk-stop-crashes',
    'autonomia afk-stop.json',
    'autonomia afk-stop-fallbacks',
    'autonomia afk-stop-failures.json',
    'memento record.json',
    'memento handoff.json',
  ]);
});
