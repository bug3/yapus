import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkAgreement } from '../../../hooks/shared/discussion/check-agreement.ts';
import { parseAgreement } from '../../../hooks/shared/discussion/parse-agreement.ts';
import { readPointKinds } from '../../../hooks/shared/discussion/read-point-kinds.ts';

test('uses the original point catalog and the same agreement digest and correction rules', () => {
  const kinds = readPointKinds();

  assert.ok(kinds.kind === 'kinds');
  const points = kinds.kinds.map((kind, i) =>
    `- P${ String(i + 1) }. ${ kind.id }, not arising: no relevant change`);
  const text = ['## Work', 'Test a cache.', '## Points', ...points, '## Ok', '- Row 2026-12:1']
    .join('\n');
  const parsed = parseAgreement(text);
  const ok = {
    kind: 'agreement', session: 'test', project: '/synthetic', choice: parsed.okChoice,
    time: '2026-12-01T12:00:00Z', quote: 'yes', quoteTime: '2026-12-01T11:00:00Z',
    id: '2026-12:1', n: 1,
  } as const;
  const record = { kind: 'rows', rows: [ok] } as const;

  assert.equal(checkAgreement(parsed, kinds.kinds, record).kind, 'agreed');
  assert.equal(checkAgreement(parseAgreement(text.replace('cache', 'plan')), kinds.kinds, record)
    .kind, 'problems');
  assert.equal(checkAgreement(parsed, kinds.kinds, { kind: 'rows', rows: [
    ok, { ...ok, kind: 'correction', corrects: ok.id, id: '2026-12:2', n: 2 },
  ] }).kind, 'problems');
});
