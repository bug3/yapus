import { reserve } from '../../../../hooks/codex/orchestra/jobs/ledger.ts';

const [, , DIR = '', CALL = ''] = process.argv;
const launch = reserve(DIR, {
  call: CALL, role: 'diff-reviewer', limit: 1, capacity: 2, tree: 'tree', generation: 1,
});

process.stdout.write(launch.kind);
