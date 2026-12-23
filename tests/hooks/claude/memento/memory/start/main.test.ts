import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { spawnWithInput } from '../../../../../../hooks/shared/spawn/spawn-with-input.ts';
import { isRecord } from '../../../../../../hooks/shared/is-record.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeStateDirs } from '../../../../../helpers/state/make-state-dirs.ts';
import type { TempFile } from '../../../../../helpers/make-temp-repo.ts';
import { makeAutoMemory } from '../../../../../helpers/memory/make-auto-memory.ts';
import { makeMemoryProject } from '../../../../../helpers/memory/make-memory-project.ts';

const RUN_SH = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks', 'run.sh');
const HOOK_NAME = 'claude/memento/memory/start';
const SUBPROCESS_TIMEOUT_MS = 10000;
const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;
const WORK_ITEM: TempFile = {
  path: 'work/site.md',
  text: '---\ndescription: "The site"\n---\n',
};
const READ_INDEX = 'Read a directory\'s index with Bash, grep "^description:"'
  + ' .yapus/memory/<directory>/*.md, when the person asks what is open or a task meets one of'
  + ' them; Grep and grep -r skip these git-ignored files; use `command grep -r`.';
const ONE_WORK_ITEM = 'Project memory is in .yapus/memory: work 1 (open items), rules 0,'
  + ` reference 0. ${ READ_INDEX }`;
const UPKEEP = 'When a line misstates the code, follow the code and repair the line; rules stand '
  + 'as set. When a lesson changes a rule of the same situation, rewrite that rule\'s file.'
  + ' When a work item is finished, move what it settled out first, a lesson already found to'
  + ' its one place and the rest to reference/, and delete its entry after, since a deleted file'
  + ' cannot be restored.';
const TIDY = 'Tidy these when the task allows: ask the person about a work item that may be'
  + ' finished, and sort what MEMORY.md holds beyond every session\'s need; an edit to an open'
  + ' entry restarts its count.';

interface Session {
  readonly env: NodeJS.ProcessEnv;
  readonly stdinText: string;
  // The state directory the plugin data directory resolves to.
  readonly dataDir: string;
}

test('writes nothing and creates nothing in a project with no memory directory', (t) => {
  const projectRoot = makeTempDir(t);
  const hookRun = runHook(makeSession(t, projectRoot, []));

  assert.deepEqual(
    [hookRun.status, hookRun.stdout, hookRun.stderr, readdirSync(projectRoot)],
    [0, '', '', []],
  );
});

test('writes the person\'s rules as context in a project with no memory directory', (t) => {
  const session = makeSession(t, makeTempDir(t), []);
  const rulesDirectory = join(String(session.env.HOME), '.yapus', 'user-data', 'rules');

  mkdirSync(rulesDirectory, { recursive: true });
  writeFileSync(join(rulesDirectory, 'paid-runs.md'), '---\ndescription: "Ask first"\n---\n');

  assert.deepEqual(getBlocks(runHook(session)), [
    `Rules for every project, in ${ rulesDirectory }/; read the file when its situation comes`
    + ' up:\npaid-runs.md: Ask first',
  ]);
});

test('writes the directories, the rules of no call and the upkeep rules as context', (t) => {
  const projectRoot = makeMemoryProject(t, [
    WORK_ITEM,
    { path: 'rules/paid-runs.md', text: '---\ndescription: "Ask before a paid run"\n---\n' },
    { path: 'rules/briefs.md', text: '---\ndescription: "Keep a brief short"\n---\n' },
    { path: 'rules/merge.md', text: '---\ndescription: "d"\nevent: "gh pr merge"\n---\n' },
    { path: 'rules/old.md', text: '---\ndescription: "d"\nsuperseded-by: "briefs"\n---\n' },
    { path: 'reference/dns.md', text: '---\ndescription: "The DNS rows"\n---\n' },
  ]);
  const hookRun = runHook(makeSession(t, projectRoot, []));

  assert.deepEqual([hookRun.status, hookRun.stderr], [0, '']);
  assert.deepEqual(JSON.parse(hookRun.stdout), {
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext: [
        `Project memory is in .yapus/memory: work 1 (open items), rules 4, reference 1. ${
          READ_INDEX }`,
        'Rules for a situation; read the file when its situation comes up:\n'
        + 'rules/briefs.md: Keep a brief short\n'
        + 'rules/paid-runs.md: Ask before a paid run',
        UPKEEP,
      ].join('\n\n'),
    },
  });
});

test('lists a work file left unchanged for 31 days and closes the list', (t) => {
  const projectRoot = makeMemoryProject(t, [WORK_ITEM]);

  setDaysBack(projectRoot, 31);

  assert.deepEqual(
    getBlocks(runHook(makeSession(t, projectRoot, []))),
    [ONE_WORK_ITEM, UPKEEP, `work/site.md: not changed for 31 days\n${ TIDY }`],
  );
});

test('lists no work file left unchanged for 29 days', (t) => {
  const projectRoot = makeMemoryProject(t, [WORK_ITEM]);

  setDaysBack(projectRoot, 29);

  assert.deepEqual(getBlocks(runHook(makeSession(t, projectRoot, []))), [ONE_WORK_ITEM, UPKEEP]);
});

test('lists an index of 21 lines with the limit it passes', (t) => {
  const projectRoot = makeMemoryProject(t, [WORK_ITEM]);
  const session = makeSession(t, projectRoot, [{ path: 'MEMORY.md', text: '- a\n'.repeat(21) }]);

  assert.deepEqual(
    getBlocks(runHook(session)),
    [ONE_WORK_ITEM, UPKEEP, `MEMORY.md: 21 lines, over 20\n${ TIDY }`],
  );
});

test('lists no index of 20 lines', (t) => {
  const projectRoot = makeMemoryProject(t, [WORK_ITEM]);
  const session = makeSession(t, projectRoot, [{ path: 'MEMORY.md', text: '- a\n'.repeat(20) }]);

  assert.deepEqual(getBlocks(runHook(session)), [ONE_WORK_ITEM, UPKEEP]);
});

test('lists an index line that links a topic file not in the auto memory directory', (t) => {
  const projectRoot = makeMemoryProject(t, [WORK_ITEM]);
  const session = makeSession(t, projectRoot, [
    { path: 'MEMORY.md', text: '# Memory\n- [Gone](gone.md): a refused file\n' },
  ]);

  assert.deepEqual(getBlocks(runHook(session)), [
    ONE_WORK_ITEM,
    UPKEEP,
    `MEMORY.md line 2: gone.md is not in the auto memory directory\n${ TIDY }`,
  ]);
});

test('lists no index line that links a topic file in the auto memory directory', (t) => {
  const projectRoot = makeMemoryProject(t, [WORK_ITEM]);
  const session = makeSession(t, projectRoot, [
    { path: 'MEMORY.md', text: '- [Kept](kept.md): a rule\n' },
    { path: 'kept.md', text: 'The rule.\n' },
  ]);

  assert.deepEqual(getBlocks(runHook(session)), [ONE_WORK_ITEM, UPKEEP]);
});

test('lists each file of the memory directory that cannot be used, with its reason', (t) => {
  const projectRoot = makeMemoryProject(t, [
    { path: 'reference/bare.md', text: 'No frontmatter.\n' },
    { path: 'rules/merge.md', text: '---\ndescription: "d"\nevent: "merge"\n---\n' },
    { path: 'rules/old.md', text: '---\ndescription: "d"\nsuperseded-by: "gone"\n---\n' },
    { path: 'work/site.md', text: '---\ndescription: "d"\nplan: "plans/site/plan.md"\n---\n' },
    { path: 'stray.md', text: '---\ndescription: "d"\n---\n' },
    { path: 'rules/deep/er.md', text: '---\ndescription: "d"\n---\n' },
  ]);

  assert.deepEqual(getBlocks(runHook(makeSession(t, projectRoot, []))).at(-1), [
    '.yapus/memory/reference/bare.md: no description',
    '.yapus/memory/rules/deep/er.md: outside work/, rules/ and reference/',
    '.yapus/memory/rules/merge.md: event "merge" is neither gh <group> <action> nor launch'
    + ' <agent type>',
    '.yapus/memory/rules/old.md: superseded-by names gone, which is not in rules/',
    '.yapus/memory/stray.md: outside work/, rules/ and reference/',
    '.yapus/memory/work/site.md: plan plans/site/plan.md does not exist',
    TIDY,
  ].join('\n'));
});

test('leaves out the index lines and keeps the rest with no index by the transcript', (t) => {
  const projectRoot = makeMemoryProject(t, [WORK_ITEM]);
  const { env } = makeSession(t, projectRoot, [{ path: 'MEMORY.md', text: '- a\n'.repeat(21) }]);
  const stdinText = JSON.stringify({
    session_id: 's1',
    transcript_path: join(makeTempDir(t), 's1.jsonl'),
  });

  setDaysBack(projectRoot, 31);

  assert.deepEqual(
    getBlocks(runHook({ env, stdinText })),
    [ONE_WORK_ITEM, UPKEEP, `work/site.md: not changed for 31 days\n${ TIDY }`],
  );
});

test('leaves out the index lines and keeps the rest with an index it cannot read', (t) => {
  const projectRoot = makeMemoryProject(t, [WORK_ITEM]);
  const { env } = makeSession(t, projectRoot, []);
  const { memoryDirectory } = makeAutoMemory(t, [{ path: 'MEMORY.md', text: '- a\n'.repeat(21) }]);
  const stdinText = JSON.stringify({
    session_id: 's1',
    transcript_path: join(dirname(memoryDirectory), 's1.jsonl'),
  });

  chmodSync(join(memoryDirectory, 'MEMORY.md'), 0o000);
  setDaysBack(projectRoot, 31);

  assert.deepEqual(
    getBlocks(runHook({ env, stdinText })),
    [ONE_WORK_ITEM, UPKEEP, `work/site.md: not changed for 31 days\n${ TIDY }`],
  );
});

// A rule's line takes 99 characters here, so a 12th would pass half the room
// the fixed lines leave under 3,000.
test('keeps 60 rules within their share of 3,000 characters and counts the ones left out', (t) => {
  const rules = [...Array.from({ length: 60 }).keys()].map((index) => ({
    path: `rules/rule-${ String(index + 10) }.md`,
    text: `---\ndescription: "${ 'd'.repeat(80) }"\n---\n`,
  }));
  const projectRoot = makeMemoryProject(t, rules);
  const blocks = getBlocks(runHook(makeSession(t, projectRoot, [])));
  const signpostLines = (blocks[1] ?? '').split('\n');

  assert.deepEqual(
    [blocks.join('\n\n').length, signpostLines.length, signpostLines.at(-1)],
    [2068, 13, 'and 49 more'],
  );
});

test('writes nothing in a session switched off', (t) => {
  const session = makeSession(t, makeMemoryProject(t, [WORK_ITEM]), []);
  const orchestraDir = join(session.dataDir, 'sessions', 's1', 'orchestra');

  mkdirSync(orchestraDir, { recursive: true });
  writeFileSync(join(orchestraDir, 'mode'), 'off');

  const hookRun = runHook(session);

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
});

test('exits 2 with one line on stderr for a data dir that names no plugin', (t) => {
  const session = makeSession(t, makeMemoryProject(t, [WORK_ITEM]), []);
  const hookRun = runHook({
    ...session,
    env: { ...session.env, CLAUDE_PLUGIN_DATA: makeTempDir(t) },
  });

  assert.deepEqual([hookRun.status, hookRun.stdout], [2, '']);
  assert.match(
    hookRun.stderr,
    /^yapus memento memory start: the plugin data directory [^\n]* is not named /u,
  );
});

test('exits 2 with one line on stderr for a memory file it cannot read', (t) => {
  const projectRoot = makeMemoryProject(t, [WORK_ITEM]);

  chmodSync(join(projectRoot, '.yapus', 'memory', WORK_ITEM.path), 0o000);

  const hookRun = runHook(makeSession(t, projectRoot, []));

  assert.deepEqual([hookRun.status, hookRun.stdout], [2, '']);
  assert.match(
    hookRun.stderr,
    /^yapus memento memory start: cannot read .*memory: EACCES.*; the memory list is not given\n$/u,
  );
});

test('writes the project\'s list for a file of the person\'s memory it cannot read', (t) => {
  const session = makeSession(t, makeMemoryProject(t, [WORK_ITEM]), []);
  const referenceDirectory = join(
    String(session.env.CLAUDE_CONFIG_DIR),
    '.yapus',
    'memory',
    'reference',
  );

  mkdirSync(referenceDirectory, { recursive: true });
  writeFileSync(join(referenceDirectory, 'secret.md'), '---\ndescription: "d"\n---\n');
  chmodSync(join(referenceDirectory, 'secret.md'), 0o000);

  const hookRun = runHook(session);

  assert.deepEqual([hookRun.status, hookRun.stderr, getBlocks(hookRun)], [
    0,
    '',
    [ONE_WORK_ITEM, UPKEEP],
  ]);
});

// A mode file that exists but cannot be read throws inside the program.
test('exits 2 with one line on stderr when the program crashes', (t) => {
  const session = makeSession(t, makeMemoryProject(t, [WORK_ITEM]), []);

  mkdirSync(join(session.dataDir, 'sessions', 's1', 'orchestra', 'mode'), { recursive: true });

  const hookRun = runHook(session);

  assert.deepEqual([hookRun.status, hookRun.stdout], [2, '']);
  assert.match(hookRun.stderr, /^yapus memento memory start: crashed: .*; tell the person\n$/u);
});

// The session of a project: the caller's environment with the home, the
// configuration directory and the plugin data directory in it in the test's
// own directories, a SessionStart payload whose transcript lies beside an
// auto memory directory holding indexFiles, and the state directory.
function makeSession(
  t: TestContext,
  projectRoot: string,
  indexFiles: readonly TempFile[],
): Session {
  const { configDirectory, memoryDirectory } = makeAutoMemory(t, indexFiles);
  const { stateDirectory, env } = makeStateDirs(t, {
    plugin: 'memento',
    origin: 'inline',
    configDirectory,
  });

  return {
    env: { ...env, CLAUDE_PROJECT_DIR: projectRoot },
    dataDir: stateDirectory,
    stdinText: JSON.stringify({
      session_id: 's1',
      hook_event_name: 'SessionStart',
      source: 'startup',
      transcript_path: join(dirname(memoryDirectory), 's1.jsonl'),
    }),
  };
}

function runHook({ env, stdinText }: Pick<Session, 'env' | 'stdinText'>) {
  return spawnWithInput('bash', [RUN_SH, HOOK_NAME], {
    encoding: 'utf8',
    env,
    input: stdinText,
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}

// Sets the project's work item as last changed the given days before now.
function setDaysBack(projectRoot: string, days: number): void {
  const seconds = (Date.now() - days * MILLISECONDS_PER_DAY) / 1000;

  utimesSync(join(projectRoot, '.yapus', 'memory', WORK_ITEM.path), seconds, seconds);
}

// The blocks of the context a run wrote as its one JSON line.
function getBlocks({ stdout }: { readonly stdout: string }): string[] {
  const output: unknown = JSON.parse(stdout);

  assert.ok(isRecord(output) && isRecord(output.hookSpecificOutput));

  return String(output.hookSpecificOutput.additionalContext).split('\n\n');
}
