import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  formatUndone,
} from '../../../../../../../hooks/claude/delegator/afk/command/words/format-undone.ts';

const NAME = '30T11-23-04Z_s1';
const END = 'refs/yapus/afk/2026-11-30T11-23-04Z/end';

test('names the handover, the kept state and its undo with no file put back', () => {
  assert.equal(
    formatUndone(NAME, {
      kind: 'undone',
      to: 'handover',
      end: END,
      restored: [],
      resumed: undefined,
    }),
    `afk undo of \`${ NAME }\`: back at the handover.\n`
      + `- The state it replaced: \`${ END }\`; \`/afk undo ${ NAME }\` brings it back.\n`
      + '- Files put back or removed again: 0.\n',
  );
});

test('names the state the last undo replaced, each file and a finished stopped undo', () => {
  const resumed = 'refs/yapus/afk/2026-11-30T11-23-04Z/resume_2026-11-30T12-00-00Z';

  assert.equal(
    formatUndone(NAME, {
      kind: 'undone',
      to: 'end',
      end: END,
      restored: ['/work/app/notes.log', '/home/x/a`b.txt'],
      resumed,
    }),
    `afk undo of \`${ NAME }\`: back at the state the last undo replaced.\n`
      + `- The state it replaced: \`${ END }\`; \`/afk undo ${ NAME }\` brings it back.\n`
      + '- Files put back or removed again: 2.\n'
      + '  - `/work/app/notes.log`\n'
      + '  - ``/home/x/a`b.txt``\n'
      + `- An undo that had stopped is finished; the state it found: \`${ resumed }\`.\n`,
  );
});
