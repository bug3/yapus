import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { plugin } from '../../../hooks/codex/package/resolve-plugins.ts';
import { codexKeys, runtimeRoot } from '../../../hooks/shared/store/layout/machine-store.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { live, makeLab } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';
import type { Probe, Step } from '../fixtures/start-provider.ts';
import { toolReplies } from '../fixtures/tool-replies.ts';

const PLAN = '2026-12/releases';
const PAGE = 'https://example.org/releases';
const MISSING = 'https://example.org/date';
const QUESTIONS = [
  ...['export', 'return', 'type'].map((subject) => ({
    question: `Which ${ subject }?`, paths: ['src/words.ts'],
  })),
  { lane: 'web', question: 'Which release and date?' },
] as const;

function parent(input: string, program: string): Step {
  const namespace = 'mcp__yapus_orchestra';
  const reply = toolReplies(input).at(-1);

  if (reply === undefined) {
    return { name: 'dive', namespace, args: { plan: PLAN, questions: QUESTIONS } };
  }

  if (reply.state === 'running') {
    return { name: 'result', namespace, args: { id: reply.id } };
  }

  if (reply.state === 'completed' && !input.includes('"name":"exec_command"')) {
    return { name: 'exec_command', args: {
      cmd: `node "${ program }" deep-dive ${ String(reply.id) }` } };
  }

  return 'finish';
}

function script(probe: Probe, thread: string, run: {
  readonly program: string; readonly voters: string[];
  readonly runtime: string; readonly folders: string[][];
}): Step {
  const { program, voters } = run;
  const input = probe.messages.at(-1) ?? '';
  const evidence = (fact: string) => ({ text: JSON.stringify({ evidence: fact }) });

  if (input.includes('fixture-task')) {
    return parent(input, program);
  }

  if (probe.tools.at(-1)?.includes('"type":"web_search"') === true) {
    const workers = readdirSync(run.runtime, { withFileTypes: true })
      .filter((session) => session.isDirectory()).flatMap(({ name }) => {
        const root = join(run.runtime, name);

        return readdirSync(root).filter((entry) => entry.startsWith('worker-'))
          .map((entry) => join(root, entry));
      });

    run.folders.push(...workers.map((path) => readdirSync(path)));
  }

  if (input.includes('unresolved questions')) {
    return { text: '{"followUps":[]}' };
  }

  if (input.includes('Verify only this claim')) {
    return evidence('Shown: src/words.ts:2 returns words\nVerdict: supported');
  }

  if (input.includes('src/words.ts')) {
    return { text: JSON.stringify({ claims: [{
      claim: 'Returns words', path: 'src/words.ts', line: 2, endLine: 2, excerpt: 'return words;',
    }] }) };
  }

  if (input.includes('Which release and date?')) {
    return { batch: [{ search: 'release date' }, { open: MISSING }, {
      text: JSON.stringify({ claims: [
        { claim: 'Version one', url: PAGE }, { claim: 'Released today', url: MISSING },
      ] }),
    }] };
  }

  if (input.includes('Search independently')) {
    voters.push(thread);
    const vote = voters.length === 1 ? 'Shown: today\nVerdict: supported'
      : 'Not shown: today\nVerdict: unsupported';

    return { batch: [{ search: 'release date' }, evidence(vote)] };
  }

  const url = input.includes(MISSING) ? MISSING : PAGE;

  return { batch: [{ open: url }, evidence(url === PAGE
    ? `Shown: ${ PAGE } version one\nVerdict: supported`
    : 'Not shown: page\nVerdict: unopened')] };
}

test('an installed mixed dive writes page evidence and the majority of three searches',
  live, async (t) => {
    const lab = makeLab(t);
    const program = join(lab.codex, 'plugins/cache/yapus/contextus', plugin('contextus').version,
      'hooks/codex/contextus/commands/main.ts');
    const directory = join(lab.cwd, '.yapus/plans', PLAN);
    const voters: string[] = [];
    const runtime = runtimeRoot(lab.env.HOME ?? '', codexKeys(lab.env));
    const folders: string[][] = [];

    mkdirSync(directory, { recursive: true });
    const probe = await runScenario(lab, (current, thread) =>
      script(current, thread, { program, voters, runtime, folders }), {
      install: () => installYapus(lab, 'contextus'),
    });
    const reply = toolReplies(probe.messages.at(-1) ?? '[]').at(-1);

    assert.equal(reply?.state, 'completed', probe.log.slice(-1200));
    assert.equal(reply.web, 'used');
    assert.deepEqual(reply.counts, { supported: 4, unsupported: 1, unverified: 0 });
    assert.equal(voters.length, 3);
    assert.equal(new Set(voters).size, 3);
    const workers = probe.messages.flatMap((input, index) =>
      input.includes('fixture-task') ? [] : [probe.tools[index] ?? '']);
    const web = workers.filter((tools) => tools.includes('"type":"web_search"'));

    assert.equal(web.length, 6);
    assert.deepEqual(folders, [[], [], [], [], [], []]);
    assert.ok(web.every((tools) => tools.includes('"external_web_access":true')));
    assert.doesNotMatch(web.join(''), /exec_command|write_stdin|mcp__|spawn_agent/);
    const files = readdirSync(join(directory, 'research'));

    assert.equal(files.length, 1);
    assert.match(files[0] ?? '', /^[a-f0-9]{8}\.md$/);
    const text = readFileSync(join(directory, 'research', files[0] ?? ''), 'utf8');

    assert.match(text, /Web research was used/);
    assert.match(text, /## Supported[^]*Version one[^]*## Not supported[^]*Released today/);
  });
