import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { appendDecisionRow } from '../../../hooks/shared/decisions/append-decision-row.ts';
import { readDecisionRows } from '../../../hooks/shared/decisions/read-decision-rows.ts';
import { readLimit } from '../../../hooks/shared/settings/read-limit.ts';
import { readMode } from '../../../hooks/shared/settings/read-mode.ts';
import { makeTempDir } from '../../helpers/make-temp-dir.ts';

test('preserves existing month ids and the defaults of a Claude only installation', (t) => {
  const root = makeTempDir(t);
  const record = join(root, 'decisions');
  const row = {
    kind: 'typed', question: 'which', choice: 'one', project: root, session: 's',
    quote: 'one', quoteTime: '2026-12-31T23:59:58Z',
  } as const;

  assert.equal(readMode(root, 's').kind, 'value');
  assert.deepEqual(readLimit(root, 's'), {
    kind: 'value',
    value: 60,
    source: 'default',
    path: join(root, 'global', 'orchestra', 'launch-limit'),
  });
  assert.equal(appendDecisionRow(record, row, '2026-12-31T23:59:59Z'), '2026-12:1');
  assert.equal(appendDecisionRow(record, row, '2027-01-01T00:00:00Z'), '2027-01:1');
  assert.deepEqual(readDecisionRows(record).rows.map((entry) => entry.id),
    ['2026-12:1', '2027-01:1']);
});
