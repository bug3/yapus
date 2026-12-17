import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { getPlanFile } from '../../../shared/plan-link/get-plan-file.ts';
import { isRecord } from '../../../shared/is-record.ts';
import { policy, type Policy } from './policy.ts';
import { validPath } from '../../session/valid-path.ts';
import { type Slice, waves } from './waves.ts';

export interface Plan {
  readonly path: string;
  readonly policy: Policy;
  readonly groups: readonly (readonly string[])[];
  readonly slices: readonly Slice[];
}

// A plan can carry a machine-readable list in a fenced yapus-slices block.
// A Markdown table remains readable even when it has no runnable schedule.
export function readPlan(cwd: string, name: string): Plan {
  const path = join(cwd, name);

  if (!validPath(name) || getPlanFile(cwd, path)?.file !== 'plan.md'
    || realpathSync(path) !== path) {
    throw new Error('Select the project plan file under .yapus/plans/YYYY-MM/topic');
  }

  const text = readFileSync(path, 'utf8');
  const block = /\x60{3}yapus-slices\r?\n([\s\S]+?)\r?\n\x60{3}/.exec(text)?.[1];
  const parsed: unknown = block === undefined ? [] : JSON.parse(block);

  if (!Array.isArray(parsed) || !parsed.every(isSlice)) {
    throw new Error('Invalid plan slices. Give an id, files and dependencies per slice');
  }

  const slices = parsed.length > 0 ? parsed.length : new Set(text.match(/\bS\d+\b/g) ?? []).size;
  const files = parsed.flatMap((step) => step.files);
  const modules = new Set(files.map((file) => file.split('/')[0]));
  const rules = policy({
    files: files.length, modules: modules.size, decided: false, slices,
    changed: 0, code: 0, checks: 0, failures: 0, deep: true,
    master: /^## Sub-plans\b/m.test(text),
    publicApi: /public (?:api|interface)/i.test(text) || block === undefined,
    shared: new Set(files).size < files.length || /shared (?:state|code path)/i.test(text),
  });

  return { path: name, policy: rules, groups: waves(parsed), slices: parsed };
}

function isSlice(slice: unknown): slice is Slice {
  return isRecord(slice) && typeof slice.id === 'string'
    && Array.isArray(slice.files) && slice.files.every((path: unknown) => typeof path === 'string')
    && Array.isArray(slice.needs)
    && slice.needs.every((need: unknown) => typeof need === 'string');
}
