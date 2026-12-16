import { existsSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { getExclusion } from '../../shared/exclusion/get-exclusion.ts';
import { runGit } from '../../shared/git/run-git.ts';
import { getHooksPath, portableDirectory } from '../../shared/hooks-path/get-hooks-path.ts';
import { getStampPath } from '../../shared/hooks-path/get-stamp-path.ts';
import { readGlobalHooksPath } from '../../shared/hooks-path/read-global-hooks-path.ts';
import { getProjectDirectory } from '../../shared/hooks-path/get-project-directory.ts';
import { isRecord } from '../../shared/is-record.ts';
import type { Hook } from '../session/read-hook.ts';
import type { Fields } from '../../shared/files/read-record.ts';
import { context, deny } from '../session/run-hook.ts';
import { writeRecord } from '../../shared/files/write-record.ts';
import { advance, delivery, supply } from './delivery.ts';
import { dashViolation } from './paths/dash-violation.ts';
import { patchFiles } from '../session/patch-files.ts';
import { promptPaths } from './paths/prompt-paths.ts';
import { readArrayCheck } from './paths/read-array-check.ts';
import { shellPaths } from './paths/shell-paths.ts';
import { isYapusSource, selectRules } from './select-rules.ts';

const UNKNOWN = 'Ordo could not establish the file list. Give explicit paths and review the diff.';

export function applyRules(hook: Hook): Fields | undefined {
  const { event, input, initial, home, env } = hook;

  if (event === 'SessionEnd' || getExclusion(initial, home, env).kind === 'excluded') {
    return undefined;
  }

  const directory = delivery(hook);

  if (event === 'PreModelRequest') {
    advance(directory);

    return undefined;
  }

  if (event === 'PostCompact') {
    return undefined;
  }

  const tool = input.tool_name;
  const isPatch = event === 'PreToolUse' && tool === 'apply_patch';
  const command = isRecord(input.tool_input) ? input.tool_input.command : undefined;

  if (event === 'PostToolUse' && tool === 'apply_patch' && typeof command === 'string') {
    const note = readArrayCheck(hook, command, directory);

    return note === undefined ? undefined : context(event, note);
  }

  const patch = isPatch && typeof command === 'string' ? patchFiles(command) : [];
  const violation = dashViolation(patch);

  if (violation !== undefined) {
    return deny(violation);
  }

  const paths = patch.length > 0 ? patch.flatMap(({ before, after }) => [before, after])
    : getPaths(hook, command);

  if (paths === undefined) {
    return undefined;
  }

  const root = runGit(['rev-parse', '--show-toplevel'], initial, env);
  const project = root.status === 0 ? root.stdout.trimEnd() : initial;
  const isStart = event === 'SessionStart' || event === 'SubagentStart';
  const workdir = isRecord(input.tool_input) && typeof input.tool_input.workdir === 'string'
    ? input.tool_input.workdir : '.';
  const targets = paths.map((path) =>
    relative(project, resolve(String(input.cwd), workdir, path)));

  if (targets.length === 0 && !isStart) {
    if (event === 'PreToolUse') {
      writeRecord(join(directory, 'uncertain.json'), { tool, turn: input.turn_id });

      return context(event, UNKNOWN);
    }

    return undefined;
  }

  const rules = selectRules(hook.root, project, targets);
  const request = { paths: targets, patch: isPatch };
  const { text, block: shouldBlock } = supply(directory, rules, request);

  if (shouldBlock) {
    return deny(`Ordo found rules for this change. Read them and retry once.\n${ text }\nRetry`);
  }

  if (isStart) {
    return context(event, `${ statusLine(hook, project) }\n${ text }`);
  }

  if (event === 'PostToolUse' && text !== '') {
    return context(event, `Review the current diff against these rules.\n${ text }`);
  }

  return text === '' ? undefined : context(event, text);
}

function getPaths(hook: Hook, command: unknown): string[] | undefined {
  const { input, event } = hook;

  if (event === 'UserPromptSubmit') {
    return promptPaths(typeof input.prompt === 'string' ? input.prompt : '');
  }

  if (event === 'PostToolUse') {
    if (input.tool_name !== 'Bash' || typeof command !== 'string'
      || shellPaths(command) !== undefined) {
      return undefined;
    }

    const changed = runGit(
      ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames'],
      hook.initial, hook.env,
    );
    const base = runGit(['rev-parse', '--show-toplevel'], hook.initial, hook.env);

    return changed.status === 0 && base.status === 0
      ? changed.stdout.split('\0').filter(Boolean).slice(0, 100)
        .map((line) => join(base.stdout.trimEnd(), line.slice(3)))
      : undefined;
  }

  if (event === 'PreToolUse') {
    if (input.tool_name === 'Bash' && typeof command === 'string') {
      return shellPaths(command) ?? [];
    }

    return input.tool_name === 'apply_patch' ? [] : undefined;
  }

  return [];
}

function statusLine(hook: Hook, project: string): string {
  const directory = join(project, getProjectDirectory());
  const scopes = join(directory, 'scopes.json');
  const version = join(directory, 'version');
  const installed = existsSync(version) ? readFileSync(version, 'utf8').trim() : 'unset';
  const portable = join(portableDirectory(hook.home), 'version');
  const machine = existsSync(portable) ? portable : getStampPath(hook.home);
  const isCurrent = existsSync(machine) && readFileSync(machine, 'utf8').trim() === hook.version
    && getHooksPath(hook.home) === readGlobalHooksPath();
  const adopter = installed === hook.version ? 'current' : 'missing or outdated';
  const setup = isYapusSource(project) ? 'built-in' : adopter;
  const lines = [`Yapus Ordo ${ hook.version }. Git hooks ${
    isCurrent ? 'current' : 'unverified' }. Repository setup ${ setup }.`];

  if (existsSync(scopes)) {
    const catalog: unknown = JSON.parse(readFileSync(scopes, 'utf8'));

    if (Array.isArray(catalog) && catalog.length <= 200
      && catalog.every((name: unknown) => typeof name === 'string'
        && /^[a-z][a-z0-9-]{0,63}$/.test(name))) {
      lines.push(`Commit scopes (project data): ${ catalog.join(', ') }`);
    }
  }

  return lines.join('\n');
}
