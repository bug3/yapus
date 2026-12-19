import assert from 'node:assert/strict';
import { chmodSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  getProjectRules,
  getRulesDirectories,
} from '../../../../../../hooks/claude/shared/decisions/store/get-rules-directories.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeMemoryProject } from '../../../../../helpers/memory/make-memory-project.ts';

const RULE = { path: 'rules/briefs.md', text: '---\ndescription: "d"\n---\n' };

test('finds the person\'s rules and configuration directory from the record directory', (t) => {
  const projectRoot = makeMemoryProject(t, [RULE]);
  const config = makeTempDir(t);

  assert.deepEqual(getRulesDirectories(join(config, '.yapus', 'decisions'), projectRoot), {
    project: join(projectRoot, '.yapus', 'memory', 'rules'),
    projectExists: true,
    person: join(config, '.yapus', 'memory', 'rules'),
    personRoot: config,
  });
});

test('finds the rules directory of a project that keeps one', (t) => {
  const projectRoot = makeMemoryProject(t, [RULE]);

  assert.deepEqual(getProjectRules(projectRoot), {
    project: join(projectRoot, '.yapus', 'memory', 'rules'),
    projectExists: true,
  });
});

test('reads a rules path that is a link to a directory as no rules directory', (t) => {
  const projectRoot = makeMemoryProject(t, []);
  const project = join(projectRoot, '.yapus', 'memory', 'rules');

  symlinkSync(join(makeMemoryProject(t, [RULE]), '.yapus', 'memory', 'rules'), project);

  assert.deepEqual(getProjectRules(projectRoot), { project, projectExists: false });
});

test('reads a project with no memory directory as one with no rules directory', (t) => {
  const projectRoot = makeTempDir(t);

  assert.deepEqual(getProjectRules(projectRoot), {
    project: join(projectRoot, '.yapus', 'memory', 'rules'),
    projectExists: false,
  });
});

// The memory start lists no rule from a memory directory it cannot search.
test('reads a memory directory that cannot be searched as no rules directory', (t) => {
  const projectRoot = makeMemoryProject(t, []);

  chmodSync(join(projectRoot, '.yapus', 'memory'), 0o600);

  assert.deepEqual(getProjectRules(projectRoot), {
    project: join(projectRoot, '.yapus', 'memory', 'rules'),
    projectExists: false,
  });
});
