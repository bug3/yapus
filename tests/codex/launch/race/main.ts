import { existsSync } from 'node:fs';
import { reserve } from '../../../../hooks/codex/orchestra/jobs/ledger.ts';

const [, , DIR = '', GATE = '', CALL = ''] = process.argv;
const POLL_MS = 1;

// The parent opens the gate while it holds the ledger's lock, so every writer is inside
// reserve before any of them can write.
const poll = setInterval(() => {
  if (existsSync(GATE)) {
    clearInterval(poll);

    const launch = reserve(DIR, {
      call: CALL, role: 'diff-reviewer', limit: 1, capacity: 2, tree: 'tree', generation: 1,
    });

    process.send?.(launch.kind);
    process.disconnect();
  }
}, POLL_MS);

process.send?.('ready');
