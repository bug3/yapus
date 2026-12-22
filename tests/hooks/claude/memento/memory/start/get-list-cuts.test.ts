import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  DESCRIPTION_LIMIT,
  getListCuts,
} from '../../../../../../hooks/claude/memento/memory/start/get-list-cuts.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import type { TempFile } from '../../../../../helpers/make-temp-repo.ts';
import { makeMemoryProject } from '../../../../../helpers/memory/make-memory-project.ts';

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
const SHORTEN = 'shorten each to its situation and action, and move the rest into its file\'s'
  + ' body.';

test('holds the limit of a description at 150 characters', () => {
  assert.equal(DESCRIPTION_LIMIT, 150);
});

test('lists nothing for a list that fits with short descriptions', (t) => {
  const projectRoot = makeMemoryProject(t, [BRIEFS]);
  const personRoot = makeMemoryProject(t, [PAID_RUNS]);

  assert.deepEqual(getListCuts(projectRoot, join(personRoot, '.yapus', 'memory', 'rules')), []);
});

// A rule's line takes 99 characters here, so a 12th would pass half the room
// the fixed lines leave.
test('lists the project\'s rules cut by their share with the count cut', (t) => {
  const projectRoot = makeMemoryProject(t, SIXTY_RULES);

  assert.deepEqual(getListCuts(projectRoot, undefined), [
    '.yapus/memory/rules/: 49 rules cut from this list by their group\'s share; read them all'
    + ' with grep "^description:" \'.yapus/memory/rules/\'*.md, then merge or shorten rules'
    + ' until none is cut, and remove one only with the person\'s ok.',
  ]);
});

// Two lines of about 1,000 characters fit in the person's share at any
// temporary path under 400 characters, and a third does not.
test('lists the person\'s rules cut by their share under their absolute directory', (t) => {
  const personRoot = makeMemoryProject(t, [
    { path: 'rules/a.md', text: `---\ndescription: "${ 'a'.repeat(1000) }"\n---\n` },
    { path: 'rules/b.md', text: `---\ndescription: "${ 'b'.repeat(1000) }"\n---\n` },
    { path: 'rules/c.md', text: `---\ndescription: "${ 'c'.repeat(1001) }"\n---\n` },
  ]);
  const directory = `${ personRoot }/.yapus/memory/rules/`;

  assert.deepEqual(getListCuts(makeTempDir(t), join(personRoot, '.yapus', 'memory', 'rules')), [
    `${ directory }: 1 rules cut from this list by their group's share; read them all with grep`
    + ` "^description:" '${ directory }'*.md, then merge or shorten rules until none is cut,`
    + ' and remove one only with the person\'s ok.',
    `3 rule descriptions pass 150 characters, the longest in ${ directory }c.md; ${ SHORTEN }`,
  ]);
});

test('lists one finding for the descriptions past the limit, by the first longest', (t) => {
  const projectRoot = makeMemoryProject(t, [
    { path: 'rules/at-limit.md', text: `---\ndescription: "${ 'l'.repeat(150) }"\n---\n` },
    { path: 'rules/first.md', text: `---\ndescription: "${ 'l'.repeat(160) }"\n---\n` },
    { path: 'rules/second.md', text: `---\ndescription: "${ 'l'.repeat(160) }"\n---\n` },
  ]);

  assert.deepEqual(getListCuts(projectRoot, undefined), [
    `2 rule descriptions pass 150 characters, the longest in .yapus/memory/rules/first.md; ${
      SHORTEN }`,
  ]);
});

test('counts no description of a rule handed at its call or replaced', (t) => {
  const projectRoot = makeMemoryProject(t, [
    BRIEFS,
    {
      path: 'rules/merge.md',
      text: `---\ndescription: "${ 'm'.repeat(151) }"\nevent: "gh pr merge"\n---\n`,
    },
    {
      path: 'rules/old.md',
      text: `---\ndescription: "${ 'o'.repeat(151) }"\nsuperseded-by: "briefs"\n---\n`,
    },
  ]);

  assert.deepEqual(getListCuts(projectRoot, undefined), []);
});

test('lists the rules once when the person\'s root is the project', (t) => {
  const projectRoot = makeMemoryProject(t, [
    { path: 'rules/long.md', text: `---\ndescription: "${ 'l'.repeat(151) }"\n---\n` },
  ]);

  assert.deepEqual(getListCuts(projectRoot, projectRoot), [
    `1 rule descriptions pass 150 characters, the longest in .yapus/memory/rules/long.md; ${
      SHORTEN }`,
  ]);
});
