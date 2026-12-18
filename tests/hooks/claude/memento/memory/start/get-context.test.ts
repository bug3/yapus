import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import {
  type Context,
  getContext,
  type Input,
} from '../../../../../../hooks/claude/memento/memory/start/get-context.ts';
import { isRecord } from '../../../../../../hooks/shared/is-record.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import type { TempFile } from '../../../../../helpers/make-temp-repo.ts';
import { makeMemoryProject } from '../../../../../helpers/memory/make-memory-project.ts';

const NOW = new Date('2026-11-23T12:00:00Z');
const WORK_ITEM: TempFile = { path: 'work/site.md', text: '---\ndescription: "The site"\n---\n' };
const SIXTY_RULES: readonly TempFile[] = [...Array.from({ length: 60 }).keys()].map((index) => ({
  path: `rules/rule-${ String(index + 10) }.md`,
  text: `---\ndescription: "${ 'd'.repeat(80) }"\n---\n`,
}));
const BRIEFS: TempFile = {
  path: 'rules/briefs.md',
  text: '---\ndescription: "Keep a brief short"\n---\n',
};
const PAID_RUNS: TempFile = {
  path: 'rules/paid-runs.md',
  text: '---\ndescription: "Ask before a paid run"\n---\n',
};
const PROJECT_CUT = '.yapus/memory/rules/: 49 rules cut from this list by their group\'s share;'
  + ' read them all with grep "^description:" \'.yapus/memory/rules/\'*.md, then merge, shorten or'
  + ' remove rules until none is cut.';
const UPKEEP_START = /^When a lesson changes a rule of the same situation, /u;
const TIDY = 'Tidy these when the task allows: ask the person about a work item that may be'
  + ' finished, and sort what MEMORY.md holds beyond every session\'s need; an edit to an open'
  + ' entry restarts its count.';
const EIGHTY_BARE_FILES: readonly TempFile[] = [...Array.from({ length: 80 }).keys()].map(
  (index) => ({ path: `reference/bare-${ String(index + 10) }.md`, text: 'No frontmatter.\n' }),
);

test('is silent in a session switched off', (t) => {
  const projectRoot = makeMemoryProject(t, [WORK_ITEM]);

  assert.deepEqual(
    getContext(makeInput({ isOff: true, projectRoot })),
    { kind: 'silence' },
  );
});

test('is silent for a project root that is not set', () => {
  assert.deepEqual(
    getContext(makeInput({})),
    { kind: 'silence' },
  );
});

test('is silent for a project root that is not absolute', (t) => {
  const projectRoot = relative(process.cwd(), makeMemoryProject(t, [WORK_ITEM]));

  assert.deepEqual(
    getContext(makeInput({ projectRoot })),
    { kind: 'silence' },
  );
});

test('is silent where a file stands in the place of the memory directory', (t) => {
  const projectRoot = makeTempDir(t);

  mkdirSync(join(projectRoot, '.yapus'));
  writeFileSync(join(projectRoot, '.yapus', 'memory'), '');

  assert.deepEqual(
    getContext(makeInput({ projectRoot })),
    { kind: 'silence' },
  );
});

test('lists the memory for stdin that is not JSON', (t) => {
  const projectRoot = makeMemoryProject(t, [WORK_ITEM]);
  const context = getContext(makeInput({ stdinText: 'not json', projectRoot }));

  assert.match(getBlocks(context)[0] ?? '', /: work 1 \(open items\), rules 0, reference 0\. /u);
});

test('writes no rules header with no rule to list', (t) => {
  const projectRoot = makeMemoryProject(t, [
    WORK_ITEM,
    { path: 'rules/merge.md', text: '---\ndescription: "d"\nevent: "gh pr merge"\n---\n' },
  ]);
  const context = getContext(makeInput({ projectRoot }));

  assert.deepEqual(
    getBlocks(context).map((block) => block.split(' ')[0]),
    ['Project', 'When'],
  );
});

// A rule's line takes 99 characters here, so a 12th would pass half the room
// the fixed lines leave.
test('keeps the project\'s rules within half the room and lists their cut first', (t) => {
  const projectRoot = makeMemoryProject(t, [
    ...SIXTY_RULES,
    { path: 'reference/bare-1.md', text: 'No frontmatter.\n' },
    { path: 'reference/bare-2.md', text: 'No frontmatter.\n' },
  ]);
  const [, signposts = '', , findings = ''] = getBlocks(getContext(makeInput({ projectRoot })));

  assert.deepEqual([signposts.split('\n').length, signposts.split('\n').at(-1), findings], [
    13,
    'and 49 more',
    `${ PROJECT_CUT }\n.yapus/memory/reference/bare-1.md: no description\n`
    + `.yapus/memory/reference/bare-2.md: no description\n${ TIDY }`,
  ]);
});

test('lists one finding for the descriptions past 150 characters, by the longest', (t) => {
  const projectRoot = makeMemoryProject(t, [
    BRIEFS,
    { path: 'rules/long.md', text: `---\ndescription: "${ 'l'.repeat(151) }"\n---\n` },
    { path: 'rules/longer.md', text: `---\ndescription: "${ 'l'.repeat(152) }"\n---\n` },
    { path: 'rules/limit.md', text: `---\ndescription: "${ 'l'.repeat(150) }"\n---\n` },
  ]);

  assert.equal(
    getBlocks(getContext(makeInput({ projectRoot }))).at(-1),
    '2 rule descriptions pass 150 characters, the longest in .yapus/memory/rules/longer.md;'
    + ' shorten each to its situation and action, and move the rest into its file\'s body.',
  );
});

test('keeps every rule and leaves out the findings past the cap with their count', (t) => {
  const projectRoot = makeMemoryProject(t, [
    { path: 'rules/briefs.md', text: '---\ndescription: "Keep a brief short"\n---\n' },
    ...EIGHTY_BARE_FILES,
  ]);
  const blocks = getBlocks(getContext(makeInput({ projectRoot })));
  const [, signposts = '', , findings = ''] = blocks;

  assert.deepEqual(
    [
      blocks.join('\n\n').length,
      signposts.split('\n').at(-1),
      findings.split('\n').length,
      findings.split('\n').at(-2),
    ],
    [2977, 'rules/briefs.md: Keep a brief short', 43, 'and 39 more'],
  );
});

test('lists the person\'s rules after the project\'s, none of a call', (t) => {
  const projectRoot = makeMemoryProject(t, [BRIEFS]);
  const configDirectory = makeMemoryProject(t, [
    PAID_RUNS,
    { path: 'rules/merge.md', text: '---\ndescription: "Squash"\nevent: "gh pr merge"\n---\n' },
    { path: 'rules/old.md', text: '---\ndescription: "d"\nsuperseded-by: "paid-runs"\n---\n' },
    { path: 'reference/dns.md', text: '---\ndescription: "The DNS rows"\n---\n' },
  ]);
  const blocks = getBlocks(getContext(makeInput({ projectRoot, configDirectory })));

  assert.deepEqual([blocks.length, ...blocks.slice(1, 3)], [
    4,
    'Rules for a situation; read the file when its situation comes up:\n'
    + 'rules/briefs.md: Keep a brief short',
    `Rules for every project, in ${ configDirectory }/.yapus/memory/rules/; read the file when`
    + ' its situation comes up:\npaid-runs.md: Ask before a paid run',
  ]);
  assert.match(blocks[3] ?? '', UPKEEP_START);
});

test('lists the person\'s rules alone in a project with no memory directory', (t) => {
  const projectRoot = makeTempDir(t);
  const configDirectory = makeMemoryProject(t, [PAID_RUNS]);

  assert.deepEqual(getBlocks(getContext(makeInput({ projectRoot, configDirectory }))), [
    `Rules for every project, in ${ configDirectory }/.yapus/memory/rules/; read the file when`
    + ' its situation comes up:\npaid-runs.md: Ask before a paid run',
  ]);
});

test('lists the person\'s rules with no project root', (t) => {
  const configDirectory = makeMemoryProject(t, [PAID_RUNS]);

  assert.deepEqual(getBlocks(getContext(makeInput({ configDirectory }))), [
    `Rules for every project, in ${ configDirectory }/.yapus/memory/rules/; read the file when`
    + ' its situation comes up:\npaid-runs.md: Ask before a paid run',
  ]);
});

test('lists the rules once when the project is the configuration directory', (t) => {
  const projectRoot = makeMemoryProject(t, [PAID_RUNS]);
  const blocks = getBlocks(
    getContext(makeInput({ projectRoot, configDirectory: `${ projectRoot }/` })),
  );

  assert.deepEqual(
    blocks.map((block) => block.split(' ')[0]),
    ['Project', 'Rules', 'When'],
  );
  assert.equal(blocks[1], 'Rules for a situation; read the file when its situation comes up:\n'
    + 'rules/paid-runs.md: Ask before a paid run');
});

test('lists the rules once when the configuration directory links to the project', (t) => {
  const projectRoot = makeMemoryProject(t, [PAID_RUNS]);
  const configDirectory = join(makeTempDir(t), 'config');

  symlinkSync(projectRoot, configDirectory);

  assert.deepEqual(
    getBlocks(getContext(makeInput({ projectRoot, configDirectory })))
      .map((block) => block.split(' ')[0]),
    ['Project', 'Rules', 'When'],
  );
});

test('lists alone a person\'s rule file that cannot be used, by its absolute path', (t) => {
  const configDirectory = makeMemoryProject(t, [
    { path: 'rules/bare.md', text: 'No frontmatter.\n' },
    { path: 'reference/bare.md', text: 'No frontmatter.\n' },
  ]);
  const context = getContext(makeInput({ projectRoot: makeTempDir(t), configDirectory }));

  assert.deepEqual(
    getBlocks(context),
    [`${ configDirectory }/.yapus/memory/rules/bare.md: no description`],
  );
});

test('gives the tidy line after the person\'s finding when the project has one', (t) => {
  const projectRoot = makeMemoryProject(t, [
    BRIEFS,
    { path: 'reference/bare.md', text: 'No frontmatter.\n' },
  ]);
  const configDirectory = makeMemoryProject(t, [
    { path: 'rules/bare.md', text: 'No frontmatter.\n' },
  ]);

  assert.equal(
    getBlocks(getContext(makeInput({ projectRoot, configDirectory }))).at(-1),
    `.yapus/memory/reference/bare.md: no description\n${
      configDirectory }/.yapus/memory/rules/bare.md: no description\n${ TIDY }`,
  );
});

test('is silent in a project with no memory where the person has no rule to list', (t) => {
  const configDirectory = makeMemoryProject(t, [
    { path: 'rules/merge.md', text: '---\ndescription: "Squash"\nevent: "gh pr merge"\n---\n' },
    { path: 'rules/old.md', text: '---\ndescription: "d"\nsuperseded-by: "old"\n---\n' },
    { path: 'reference/dns.md', text: '---\ndescription: "The DNS rows"\n---\n' },
  ]);

  assert.deepEqual(
    getContext(makeInput({ projectRoot: makeTempDir(t), configDirectory })),
    { kind: 'silence' },
  );
});

test('is silent for a configuration directory that is not absolute', (t) => {
  const configDirectory = relative(process.cwd(), makeMemoryProject(t, [PAID_RUNS]));

  assert.deepEqual(
    getContext(makeInput({ projectRoot: makeTempDir(t), configDirectory })),
    { kind: 'silence' },
  );
});

// The person's header holds a temporary path, so the count cut is not fixed.
test('keeps the person\'s rules within their share when the project\'s rules are cut', (t) => {
  const projectRoot = makeMemoryProject(t, SIXTY_RULES);
  const configDirectory = makeMemoryProject(t, [PAID_RUNS]);
  const [, signposts = '', personRules = '', , findings = ''] = getBlocks(
    getContext(makeInput({ projectRoot, configDirectory })),
  );

  assert.deepEqual(personRules.split('\n').slice(1), ['paid-runs.md: Ask before a paid run']);
  assert.match(signposts, /\nand \d+ more$/u);
  assert.match(findings, /^\.yapus\/memory\/rules\/: \d+ rules cut from this list /u);
});

// The configuration directory is a link of 200 characters, so the room the
// fixed lines leave is 2,059 on every machine. The project's half, 1,029,
// holds 10 lines of 99 characters and their count, 1,002, and leaves 27; the
// person's 30 percent, 617, and those 27 hold 6 lines of 93 characters and
// their count, 570, and not 7, 663.
test('keeps the person\'s rules within 30 percent of the room after the project\'s', (t) => {
  const projectRoot = makeMemoryProject(t, SIXTY_RULES);
  const parent = makeTempDir(t);
  const configDirectory = join(parent, 'c'.repeat(199 - parent.length));

  symlinkSync(makeMemoryProject(t, SIXTY_RULES), configDirectory);

  const [, signposts = '', personRules = ''] = getBlocks(
    getContext(makeInput({ projectRoot, configDirectory })),
  );

  assert.deepEqual(
    [signposts.split('\n').length, signposts.split('\n').at(-1)],
    [12, 'and 50 more'],
  );
  assert.deepEqual(
    [personRules.split('\n').length, personRules.split('\n').at(-1)],
    [8, 'and 54 more'],
  );
});

// The kept and the left-out lines of 60 rules add up to 60.
test('keeps 60 of the person\'s rules within 3,000 characters with the count left out', (t) => {
  const configDirectory = makeMemoryProject(t, SIXTY_RULES);
  const context = getContext(makeInput({ projectRoot: makeTempDir(t), configDirectory }));
  const blocks = getBlocks(context);
  const lines = (blocks[0] ?? '').split('\n');
  const leftOut = Number(/^and (?<count>\d+) more$/u.exec(lines.at(-1) ?? '')?.groups?.count);

  assert.ok(blocks.join('\n\n').length <= 3000);
  assert.equal(lines.length - 2 + leftOut, 60);
});

test('lists the project\'s memory when a file beside the person\'s rules cannot be read', (t) => {
  const projectRoot = makeMemoryProject(t, [BRIEFS]);
  const configDirectory = makeMemoryProject(t, [
    PAID_RUNS,
    { path: 'reference/secret.md', text: '---\ndescription: "d"\n---\n' },
    { path: 'work/bare.md', text: 'No frontmatter.\n' },
  ]);

  chmodSync(join(configDirectory, '.yapus', 'memory', 'reference', 'secret.md'), 0o000);

  assert.deepEqual(
    getBlocks(getContext(makeInput({ projectRoot, configDirectory })))
      .map((block) => block.split('\n').at(-1)?.split(' ')[0]),
    ['Project', 'rules/briefs.md:', 'paid-runs.md:', 'When'],
  );
});

test('lists the project\'s rules and a finding for a person\'s rule it cannot read', (t) => {
  const projectRoot = makeMemoryProject(t, [BRIEFS]);
  const configDirectory = makeMemoryProject(t, [PAID_RUNS]);
  const rulesDirectory = join(configDirectory, '.yapus', 'memory', 'rules');

  chmodSync(join(rulesDirectory, 'paid-runs.md'), 0o000);

  const blocks = getBlocks(getContext(makeInput({ projectRoot, configDirectory })));

  assert.deepEqual([blocks.length, blocks[1], blocks[3]], [
    4,
    'Rules for a situation; read the file when its situation comes up:\n'
    + 'rules/briefs.md: Keep a brief short',
    `${ rulesDirectory }/: cannot be read (EACCES: permission denied, open '${
      rulesDirectory }/paid-runs.md')`,
  ]);
  assert.match(blocks[2] ?? '', UPKEEP_START);
});

test('gives the finding alone in a project with no memory where the person\'s rules fail', (t) => {
  const configDirectory = makeMemoryProject(t, [PAID_RUNS]);
  const rulesDirectory = join(configDirectory, '.yapus', 'memory', 'rules');

  chmodSync(join(rulesDirectory, 'paid-runs.md'), 0o000);

  assert.deepEqual(
    getBlocks(getContext(makeInput({ projectRoot: makeTempDir(t), configDirectory }))),
    [
      `${ rulesDirectory }/: cannot be read (EACCES: permission denied, open '${
        rulesDirectory }/paid-runs.md')`,
    ],
  );
});

test('is silent in a project with no memory where only a file beside the rules fails', (t) => {
  const configDirectory = makeMemoryProject(t, [
    { path: 'reference/secret.md', text: '---\ndescription: "d"\n---\n' },
  ]);

  chmodSync(join(configDirectory, '.yapus', 'memory', 'reference', 'secret.md'), 0o000);

  assert.deepEqual(
    getContext(makeInput({ projectRoot: makeTempDir(t), configDirectory })),
    { kind: 'silence' },
  );
});

// A session that is on, at NOW, with stdin {} and no directory but those
// given.
function makeInput(fields: Partial<Input>): Input {
  return {
    stdinText: '{}',
    isOff: false,
    projectRoot: undefined,
    configDirectory: undefined,
    now: NOW,
    ...fields,
  };
}

// The blocks of the context an output holds.
function getBlocks(context: Context): string[] {
  assert.ok(context.kind === 'output');

  const output: unknown = JSON.parse(context.json);

  assert.ok(isRecord(output) && isRecord(output.hookSpecificOutput));

  return String(output.hookSpecificOutput.additionalContext).split('\n\n');
}
