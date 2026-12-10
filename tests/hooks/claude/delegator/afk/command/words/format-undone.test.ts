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
      skipped: [],
      resumed: undefined,
      detached: [],
    }),
    `afk undo of \`${ NAME }\`: back at the handover.\n`
      + `- The state it replaced: \`${ END }\`; \`/afk undo ${ NAME }\` brings it back.\n`
      + '- Files put back or removed again: 0.\n',
  );
});

test('names the state the last undo replaced, each file, each skip and a stopped undo', () => {
  const resumed = 'refs/yapus/afk/2026-11-30T11-23-04Z/resume_2026-11-30T12-00-00Z';

  assert.equal(
    formatUndone(NAME, {
      kind: 'undone',
      to: 'end',
      end: END,
      restored: ['/work/app/notes.log', '/home/x/a`b.txt'],
      skipped: [
        { original: '/work/app/gone.log', reason: 'its copy is gone' },
        { original: 'relative.txt', reason: 'its recorded path is not absolute' },
      ],
      resumed,
      detached: [],
    }),
    `afk undo of \`${ NAME }\`: back at the state the last undo replaced.\n`
      + `- The state it replaced: \`${ END }\`; \`/afk undo ${ NAME }\` brings it back.\n`
      + '- Files put back or removed again: 2.\n'
      + '  - `/work/app/notes.log`\n'
      + '  - ``/home/x/a`b.txt``\n'
      + '- Files not put back: 2.\n'
      + '  - `/work/app/gone.log`: its copy is gone.\n'
      + '  - `relative.txt`: its recorded path is not absolute.\n'
      + `- An undo that had stopped is finished; the state it found: \`${ resumed }\`.\n`,
  );
});

test('names the work tree it restored', () => {
  assert.equal(
    formatUndone(NAME, {
      kind: 'undone',
      to: 'handover',
      end: END,
      restored: [],
      skipped: [],
      resumed: undefined,
      detached: [],
    }, '/work/app-worktree'),
    `afk undo of \`${ NAME }\`: back at the handover.\n`
      + '- Work tree: `/work/app-worktree`.\n'
      + `- The state it replaced: \`${ END }\`; \`/afk undo ${ NAME }\` brings it back.\n`
      + '- Files put back or removed again: 0.\n',
  );
});

test('names each other work tree it detached with the branch it was on', () => {
  assert.equal(
    formatUndone(NAME, {
      kind: 'undone',
      to: 'handover',
      end: END,
      restored: [],
      skipped: [],
      resumed: undefined,
      detached: [
        { path: '/work/app-landing', branch: 'feat/landing' },
        { path: '/work/app-slice', branch: 'feat/landing-s1' },
      ],
    }),
    `afk undo of \`${ NAME }\`: back at the handover.\n`
      + `- The state it replaced: \`${ END }\`; \`/afk undo ${ NAME }\` brings it back.\n`
      + '- Files put back or removed again: 0.\n'
      + '- Other work trees detached at their commit, since the undo moved or deleted their '
      + 'branch: 2.\n'
      + '  - `/work/app-landing`: off `feat/landing`.\n'
      + '  - `/work/app-slice`: off `feat/landing-s1`.\n',
  );
});
