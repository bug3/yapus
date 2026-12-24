import { join } from 'node:path';
import type { Fields } from '../../../../shared/files/read-record.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { projectIdentity } from '../../../../shared/history/project-identity.ts';
import { isRecord } from '../../../../shared/is-record.ts';
import { readChange } from '../../../orchestra/review/read-change.ts';
import { readFinishReview } from '../../../orchestra/review/read-finish-review.ts';
import { isRole, type Role } from '../../../orchestra/roles/roles.ts';
import type { Hook } from '../../../session/read-hook.ts';
import { validPath } from '../../../session/valid-path.ts';

export const START = 'mcp__yapus_orchestra__start';

const DIVE = 'mcp__yapus_orchestra__dive';
// The worker that acts through the person's connected apps stays out of a run.
const OPERATOR: Role = 'mcp-operator';
// The workers whose plan stands in the main checkout, wherever the session works.
const PLANNERS: readonly Role[] = ['plan-writer', 'plan-reviewer'];
const REVIEWERS: readonly Role[] = ['diff-reviewer', 'bug-hunter'];

type Call = Pick<Fields, 'tool_name' | 'tool_input'>;

// None for a call that is not the start of a Codex worker or a dive, or that names a role a run
// may not start.
export type WorkerCalls =
  | { readonly kind: 'none' }
  | { readonly kind: 'unreadable'; readonly cause: string }
  | { readonly kind: 'calls'; readonly calls: readonly Fields[] };

// The start of a Codex worker or a dive as the calls of the main agent that would do the same:
// a read of each file the worker is given, the paths of the diff for a review, a web search for a
// question to the web and the command a runner is named. What a worker then does itself is not
// judged: it only reads or searches the web, or it works in a folder of its own with no network.
// At least one call stands for every start; a scope that cannot be read is unreadable.
export function workerCalls(hook: Hook): WorkerCalls {
  const { input } = hook;
  const args = input.tool_input;

  if (!isRecord(args) || (input.tool_name !== DIVE && input.tool_name !== START)) {
    return { kind: 'none' };
  }

  const isDive = input.tool_name === DIVE;

  if (!isDive && (!isRole(args.role) || args.role === OPERATOR)) {
    return { kind: 'none' };
  }

  try {
    const calls = isDive ? diveCalls(hook.initial, args) : roleCalls(hook, args);

    return calls.length === 0 ? { kind: 'unreadable', cause: 'it names nothing to read' }
      : { kind: 'calls', calls: calls.map((call) => ({ ...input, ...call })) };
  } catch (error) {
    return { kind: 'unreadable', cause: getFirstLine(error) };
  }
}

function roleCalls(hook: Hook, args: Fields): Call[] {
  const { initial, env } = hook;
  const { role, base, command, criteria } = args;
  const project = projectIdentity(initial, env);

  if (role === 'web-researcher') {
    return [search(criteria)];
  }

  // A runner works in a copy of the checkout and gets no file by name.
  if (role === 'runner') {
    return [read(project.directory, '.'), ...typeof command === 'string'
      ? [{ tool_name: 'Bash', tool_input: { command } }] : []];
  }

  if (role === 'diff-reviewer' && args.finishItem !== undefined) {
    const { change, root } = readFinishReview(hook, args.finishItem);

    return reads(root, change.paths);
  }

  if (REVIEWERS.some((reviewer) => reviewer === role)) {
    const { paths } = readChange(initial, env, typeof base === 'string' ? base : undefined);

    return reads(project.directory, paths);
  }

  return reads(PLANNERS.some((planner) => planner === role) ? project.primary
    : project.directory, args.paths);
}

function diveCalls(initial: string, { questions }: Fields): Call[] {
  return Array.isArray(questions) ? questions.filter(isRecord).flatMap((question) =>
    question.lane === 'web' ? [search(question.question)] : reads(initial, question.paths)) : [];
}

function reads(root: string, paths: unknown): Call[] {
  if (!Array.isArray(paths) || !paths.every((path: unknown) =>
    typeof path === 'string' && validPath(path))) {
    throw new Error('Name relative file paths inside the workspace');
  }

  return paths.map((path: string) => read(root, path));
}

function read(root: string, path: string): Call {
  return { tool_name: 'Read', tool_input: { file_path: join(root, path) } };
}

function search(query: unknown): Call {
  return { tool_name: 'WebSearch', tool_input: { query } };
}
