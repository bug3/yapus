import { autonomia } from './entries/autonomia.ts';
import { contextus } from './entries/contextus.ts';
import { memento } from './entries/memento.ts';
import { orchestra } from './entries/orchestra.ts';
import { ordo } from './entries/ordo.ts';

import type { Skill } from './write-skills.ts';

export interface Entry {
  readonly skills?: readonly Skill[];
  readonly hook: string;
  readonly events: readonly string[];
  readonly files: readonly string[];
  readonly server?: string;
}

const PLUGINS: ReadonlyMap<string, () => Entry> = new Map([
  ['autonomia', autonomia], ['contextus', contextus], ['memento', memento],
  ['orchestra', orchestra], ['ordo', ordo],
]);

export function entries(name: string): Entry {
  return PLUGINS.get(name)?.() ?? { hook: 'hooks/codex/session/main.ts', events: [], files: [] };
}
