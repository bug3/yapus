import assert from 'node:assert/strict';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkCommand } from '../../../../hooks/codex/orchestra/check-command.ts';
import { reserve, settle } from '../../../../hooks/codex/orchestra/jobs/ledger.ts';
import { sources } from '../../../../hooks/codex/orchestra/roles/sources.ts';
import type { Hook } from '../../../../hooks/codex/session/read-hook.ts';
import { type Lab, makeLab, PATCH } from '../../fixtures/make-lab.ts';

const FILE = 'src/words.ts';
const NEW_FILE = 'src/letters.ts';
const MOVE = PATCH.replace(`Update File: ${ FILE }`, `$&\n*** Move to: ${ NEW_FILE }`);
const DELETION = `*** Begin Patch\n*** Delete File: ${ FILE }\n*** End Patch`;
const ADDITION = `*** Begin Patch\n*** Add File: ${ NEW_FILE }\n+export {};\n*** End Patch`;

test('refuses a proposal that deletes a file changed since its worker read it', async (t) => {
  const lab = makeLab(t);

  propose(lab, 'first', { paths: [FILE], patch: DELETION });
  appendFileSync(join(lab.cwd, FILE), '// not saved anywhere else\n');

  const answer = await apply(lab, DELETION);

  assert.match(JSON.stringify(answer), /"permissionDecision":"deny"/);
  assert.match(JSON.stringify(answer), /src\/words\.ts/);
});

test('refuses a proposal that adds a file made since its worker started', async (t) => {
  const lab = makeLab(t);

  propose(lab, 'first', { paths: [NEW_FILE], patch: ADDITION });
  writeFileSync(join(lab.cwd, NEW_FILE), '// not saved anywhere else\n');

  assert.match(JSON.stringify(await apply(lab, ADDITION)), /"permissionDecision":"deny"/);
});

test('refuses a proposal that moves a file onto one made since its worker started', async (t) => {
  const lab = makeLab(t);

  propose(lab, 'first', { paths: [FILE, NEW_FILE], patch: MOVE });
  writeFileSync(join(lab.cwd, NEW_FILE), '// not saved anywhere else\n');

  const answer = await apply(lab, MOVE);

  assert.match(JSON.stringify(answer), /"permissionDecision":"deny"/);
  assert.match(JSON.stringify(answer), /src\/letters\.ts/);
});

test('lets a move through while no file stands at its destination', async (t) => {
  const lab = makeLab(t);

  propose(lab, 'first', { paths: [FILE, NEW_FILE], patch: MOVE });
  appendFileSync(join(lab.cwd, FILE), '// kept by the patch tool\n');

  assert.equal(await apply(lab, MOVE), undefined);
});

test('lets a deletion through that no worker proposed', async (t) => {
  const lab = makeLab(t);

  propose(lab, 'first', { paths: [FILE], patch: PATCH });
  appendFileSync(join(lab.cwd, FILE), '// changed since\n');

  assert.equal(await apply(lab, DELETION), undefined);
});

test('lets a deletion through while the file is as its worker read it', async (t) => {
  const lab = makeLab(t);

  propose(lab, 'first', { paths: [FILE], patch: DELETION });

  assert.equal(await apply(lab, DELETION), undefined);
});

test('lets an addition through while no file stands at its path', async (t) => {
  const lab = makeLab(t);

  propose(lab, 'first', { paths: [NEW_FILE], patch: ADDITION });

  assert.equal(await apply(lab, ADDITION), undefined);
});

test('lets an update of a changed file through, whose lines the patch tool matches', async (t) => {
  const lab = makeLab(t);

  propose(lab, 'first', { paths: [FILE], patch: PATCH });
  appendFileSync(join(lab.cwd, FILE), '// kept by the patch tool\n');

  assert.equal(await apply(lab, PATCH), undefined);
});

test('lets a deletion through that a second worker proposed for the changed file', async (t) => {
  const lab = makeLab(t);

  propose(lab, 'first', { paths: [FILE], patch: DELETION });
  appendFileSync(join(lab.cwd, FILE), '// read by the second worker\n');
  propose(lab, 'second', { paths: [FILE], patch: DELETION });

  assert.equal(await apply(lab, DELETION), undefined);
});

// Records a builder's completed proposal over the files as they are now.
function propose(
  lab: Lab, call: string,
  { paths, patch }: { readonly paths: readonly string[]; readonly patch: string },
): void {
  const directory = join(lab.root, 'runtime', 'orchestra');
  const job = reserve(directory, {
    role: 'builder', call, tree: sources(lab.cwd, paths, true).tree,
    generation: 1, limit: 10, capacity: 2, paths,
  });

  settle(directory, job.id, {
    state: 'completed', verdict: 'PROPOSAL', generation: 1, text: patch,
  });
}

// Orchestra's answer before the session's patch tool runs.
function apply(lab: Lab, patch: string): ReturnType<typeof checkCommand> {
  const hook: Hook = {
    env: lab.env, runtime: join(lab.root, 'runtime'), initial: lab.cwd, root: lab.root,
    home: lab.root, plugin: 'orchestra', version: '1', dependencies: [], session: 'test',
    event: 'PreToolUse', input: {
      tool_name: 'apply_patch', tool_input: { command: patch }, tool_use_id: 'call_1',
      cwd: lab.cwd,
    },
  };

  return checkCommand(hook);
}
