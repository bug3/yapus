import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { resolvePlugins, SOURCE } from '../../../hooks/codex/package/resolve-plugins.ts';
import { makeTempDir } from '../../helpers/make-temp-dir.ts';
import { runGit } from '../../helpers/run-git.ts';
import { claudeSession, type Observation } from '../fixtures/claude/claude-session.ts';
import { makeLab } from '../fixtures/make-lab.ts';
import { unpackTree } from '../fixtures/unpack-tree.ts';

const CLAUDE = {
  timeout: 120000, skip: process.env.YAPUS_CLAUDE_LIVE !== '1' && 'opt in with test:claude:live',
} as const;

const TYPESCRIPT_RULES = [
  'code.md', 'engineering.md', 'identifiers.md', 'names.md', 'principles.md', 'typescript.md',
] as const;

// The body of each TypeScript rule as the local Messages provider matches it
// against the JSON request.
function getMarkers(): string[] {
  return TYPESCRIPT_RULES.map((rule) => {
    const name = `${ basename(rule, '.md').toUpperCase() }.md`;
    const text = readFileSync(join(SOURCE, 'standards', name), 'utf8');
    const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim();

    assert.notEqual(body, '', name);

    return JSON.stringify(body).slice(1, -1);
  });
}

test('standalone Ordo records the TypeScript rules delivered on Read', CLAUDE, async (t) => {
  const lab = makeLab(t);
  const step = { name: 'Read', input: { file_path: join(lab.cwd, 'src/words.ts') } };
  const markers = getMarkers();
  const probe = await claudeSession(lab, SOURCE, {
    arm: 'ordo', steps: [step], observe: TYPESCRIPT_RULES, markers,
  });

  assert.equal(probe.requests[0]?.rule, false);
  assert.equal(probe.requests[1]?.read, true);
  assert.equal(probe.requests[1].rule, true);
  assert.deepEqual(probe.requests[1].matched, markers);
  assert.deepEqual(probe.loaded, TYPESCRIPT_RULES);
});

test('Claude Code Read receives TS-3 at baseline and with Codex support', CLAUDE, async (t) => {
  await compare(t, 'Read');
});

test('Claude Code cat receives the same rule from both marketplaces', CLAUDE, async (t) => {
  await compare(t, 'cat src/words.ts');
});

test('Claude Code compound shell keeps its actual baseline behavior', CLAUDE, async (t) => {
  await compare(t, 'cat src/words.ts && echo done');
});

test('Ordo delivers the TypeScript rules from an alternate Claude config directory', CLAUDE,
  async (t) => {
    const lab = makeLab(t);
    const rules = join(lab.root, 'claude', 'rules', 'yapus', 'ordo');
    const step = { name: 'Read', input: { file_path: join(lab.cwd, 'src/words.ts') } };
    const markers = getMarkers();
    const probe = await claudeSession(lab, SOURCE, {
      arm: 'ordo', custom: true, steps: [step], observe: TYPESCRIPT_RULES, markers,
    });

    assert.deepEqual(TYPESCRIPT_RULES.filter((rule) => !existsSync(join(rules, rule))), []);
    assert.equal(existsSync(join(lab.root, 'home', '.claude', 'rules')), false);
    assert.equal(probe.requests[1]?.read, true);
    assert.equal(probe.requests[1].rule, true);
    assert.deepEqual(probe.requests[1].matched, markers);
    assert.deepEqual(probe.loaded, TYPESCRIPT_RULES);
  });

const SINGLE = ['ordo', 'memento', 'orchestra', 'contextus', 'autonomia'] as const;

for (const name of SINGLE) {
  test(`Claude Code installs ${ name } with the same dependencies and commands`, CLAUDE,
    async (t) => {
      const ref = process.env.YAPUS_VERSIONS_BASE
        ?? runGit(['merge-base', 'main', 'HEAD'], SOURCE).trim();
      const read = async (source: string) => {
        const info = await claudeSession(makeLab(t), source, { arm: name, steps: [] });

        return { skills: info.skills, roles: info.agentRoles, requests: info.requests };
      };
      const before = await read(unpackTree(makeTempDir(t), ref));
      const after = await read(SOURCE);
      const owners = [...new Set(after.skills.map((skill) => skill.split(':')[0]))].sort();

      t.diagnostic(JSON.stringify({ name, owners, skills: after.skills.length,
        roles: after.roles.length }));
      assert.deepEqual(after, before);
      assert.deepEqual(owners, resolvePlugins(name).sort());
    });
}

async function compare(t: TestContext, command: string): Promise<void> {
  const ref = process.env.YAPUS_VERSIONS_BASE ?? runGit(['merge-base', 'main', 'HEAD'], SOURCE)
    .trim();
  const base = unpackTree(makeTempDir(t), ref);
  const probe = async (source: string) => {
    const lab = makeLab(t);
    const step = command === 'Read'
      ? { name: command, input: { file_path: join(lab.cwd, 'src/words.ts') } }
      : { name: 'Bash', input: { command } };

    return claudeSession(lab, source, { arm: 'yapus', steps: [step], observe: TYPESCRIPT_RULES });
  };
  const before = await probe(base);
  const after = await probe(SOURCE);
  const summary = (observed: Observation) => ({
    requests: observed.requests, skills: observed.skills,
    loaded: observed.loaded, roles: observed.agentRoles,
  });

  t.diagnostic(JSON.stringify({ command, before: before.elapsed, after: after.elapsed,
    skills: after.skills.length, roles: after.agentRoles.length, requests: after.requests,
    loaded: after.loaded }));
  assert.deepEqual(summary(after), summary(before));
  assert.equal(after.skills.filter((name) => name !== 'contextus:deep-dive').length, 16);
  assert.ok(after.skills.includes('contextus:deep-dive'));
  assert.equal(after.agentRoles.length, 11);
  assert.equal(after.requests[0]?.orchestra, true);
  assert.equal(after.requests[0].rule, false);
  assert.equal(after.requests[1]?.read, true);
  assert.equal(after.requests[1].rule, true);
  assert.deepEqual(after.loaded, TYPESCRIPT_RULES);
}
