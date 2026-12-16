import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readRecord, type Fields } from '../../../shared/files/read-record.ts';
import { writeRecord } from '../../../shared/files/write-record.ts';
import { runGit } from '../../../shared/git/run-git.ts';
import { settingsRoot } from '../../../shared/history/machine-root.ts';
import { sumLines } from '../../../shared/orchestra/sum-lines.ts';
import { readBugHunt } from '../../../shared/settings/read-bug-hunt.ts';
import type { Hook } from '../../session/read-hook.ts';
import { snapshot } from '../jobs/ledger.ts';
import { readChange } from '../review/read-change.ts';
import { policy } from './policy.ts';

export function stopReview(hook: Hook): Fields | undefined {
  const { initial, env, event, runtime, home, session } = hook;
  const directory = join(runtime, 'orchestra');
  const file = join(directory, 'start.json');
  const git = (args: readonly string[]) => runGit(args, initial, env);
  const head = git(['rev-parse', '--verify', 'HEAD']);

  if (head.status !== 0) {
    return undefined;
  }

  if (event === 'SessionStart') {
    if (!existsSync(file)) {
      const status = git(['status', '--porcelain', '--untracked-files=no']);

      writeRecord(file, {
        revision: head.stdout.trim(), clean: status.status === 0 && status.stdout === '',
      });
    }

    return undefined;
  }

  if (!existsSync(file) || hook.input.stop_hook_active === true) {
    return undefined;
  }

  const { revision, clean } = readRecord(file);

  if (clean !== true || typeof revision !== 'string' || !/^[0-9a-f]{40,64}$/.test(revision)) {
    return undefined;
  }

  const diff = git(['diff', '--numstat', '-z', '--no-renames', revision, '--']);

  if (diff.status !== 0 || diff.stdout === '') {
    return undefined;
  }

  const entries = diff.stdout.split('\0').filter(Boolean);
  const lines = entries.reduce((total, entry) => {
    const [added, deleted] = entry.split('\t');

    return added === '-' ? total : total + Number(added) + Number(deleted);
  }, 0);
  const hunt = readBugHunt(settingsRoot(home), session);
  const rules = policy({
    files: entries.length, modules: 1, slices: 1, changed: lines, checks: 1, decided: true,
    code: sumLines(diff.stdout), failures: 0,
    bugHunt: hunt.kind === 'value' && hunt.value === 'on',
    planOnly: entries.every((entry) => /^\d+\t\d+\t\.yapus\/plans\//.test(entry)),
  });

  if (!rules.review && rules.hunters === 0) {
    return undefined;
  }

  const { jobs } = snapshot(directory);
  const hasCommits = revision !== head.stdout.trim();
  const range = hasCommits ? revision : undefined;
  let tree: string;

  try {
    ({ tree } = readChange(initial, env, range));
  } catch {
    return { systemMessage: 'Incomplete diff. Verify the change before finishing.' };
  }

  const matching = jobs.filter((job) => job.tree === tree && job.state === 'completed');
  const latest = matching.findLast((job) => job.role === 'diff-reviewer');
  const hunters = matching.filter((job) => job.role === 'bug-hunter' && job.verdict === 'DONE');
  const missing = [
    ...rules.review && latest?.verdict !== 'APPROVE' ? ['an independent diff review'] : [],
    ...hunters.length < rules.hunters ? ['two independent bug hunts'] : [],
  ];

  if (missing.length === 0) {
    return undefined;
  }

  return { decision: 'block', reason: `Orchestra requires ${ missing.join(' and ') }. `
    + `Use the start tool for the current tree (base ${ revision }). `
    + 'If blocked by limits or evidence, report the gap and stop.' };
}
