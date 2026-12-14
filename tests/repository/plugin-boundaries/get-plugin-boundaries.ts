import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { isRecord } from '../../../hooks/shared/is-record.ts';

const MARKETPLACE = join('.claude-plugin', 'marketplace.json');
const MANIFEST = join('.claude-plugin', 'plugin.json');
const HOOKS = join('hooks', 'hooks.json');
const RUNTIME = 'runtime';
// Where a plugin's runtime link points: the repository's hooks/.
const RUNTIME_TARGET = '../../hooks';
// A registered command: a shell step before the first runner, the runner,
// the program up to the shell's end of a word, and what follows it.
const RUN_COMMAND = /^(.*?)bash "\$\{CLAUDE_PLUGIN_ROOT\}\/runtime\/run\.sh" ([^\s;&|()<>]+)(.*)$/su;
// The kinds of a plugin's components, each the directory that holds them.
const COMPONENT_KINDS = ['agents', 'skills', 'workflows'] as const;

// One registered hook command: its plugin, event, matcher, `if`, program,
// timeout, onFailure, and the rest of the command after the program, its
// arguments and its fallback, then the shell step before run.sh when the
// command opens with one; a field the registration leaves out is ''. A
// command that does not run a program through run.sh has the program '' and
// the whole command as its rest.
export type Registration = readonly [
  plugin: string,
  event: string,
  matcher: string,
  condition: string,
  program: string,
  timeout: string,
  onFailure: string,
  rest: string,
  step?: string,
];

// One skill, agent or workflow of a plugin, named by its directory or file.
export type Component = readonly [plugin: string, kind: string, name: string];

// One plugin's manifest naming another as a dependency.
export type Dependency = readonly [plugin: string, dependency: string];

export interface PluginBoundaries {
  // The plugins the marketplace lists, in its order.
  readonly plugins: readonly string[];
  readonly registrations: readonly Registration[];
  readonly components: readonly Component[];
  // The listed plugins whose runtime is not a link to the repository's hooks/.
  readonly withoutRuntime: readonly string[];
  readonly dependencies: readonly Dependency[];
  // The plugins of one dependency cycle, the first one again at the end, or
  // none when the dependencies hold no cycle.
  readonly cycle: readonly string[];
}

interface Plugin {
  readonly name: string;
  readonly directory: string;
}

// Where each plugin the marketplace under root lists draws its line: its hook
// registrations, its skills, agents and workflows, its runtime link and its
// dependencies. The registrations, the components and the dependencies are
// sorted; the plugins and those without a runtime link keep the
// marketplace's order. A marketplace or a manifest that is missing or not
// JSON throws.
export function getPluginBoundaries(root: string): PluginBoundaries {
  const plugins = readPlugins(root);
  const dependencies = plugins.flatMap(readDependencies).toSorted(compareRows);

  return {
    plugins: plugins.map(({ name }) => name),
    registrations: plugins.flatMap(readRegistrations).toSorted(compareRows),
    components: plugins.flatMap(readComponents).toSorted(compareRows),
    withoutRuntime: plugins.filter((plugin) => !hasRuntime(plugin)).map(({ name }) => name),
    dependencies,
    cycle: findCycle(dependencies),
  };
}

function readPlugins(root: string): Plugin[] {
  const entries = getField(readJson(join(root, MARKETPLACE)), 'plugins');

  return (Array.isArray(entries) ? entries : []).map((entry: unknown) => ({
    name: toText(getField(entry, 'name')),
    directory: join(root, toText(getField(entry, 'source'))),
  }));
}

function readRegistrations({ name, directory }: Plugin): Registration[] {
  const path = join(directory, HOOKS);
  const events = getField(existsSync(path) ? readJson(path) : undefined, 'hooks');

  return Object.entries(isRecord(events) ? events : {}).flatMap(([event, groups]) => (
    toArray(groups).flatMap((group) => toArray(getField(group, 'hooks')).map((hook) => {
      const command = toText(getField(hook, 'command'));
      const match = RUN_COMMAND.exec(command);
      const step = match?.[1] ?? '';
      const row = [
        name,
        event,
        toText(getField(group, 'matcher')),
        toText(getField(hook, 'if')),
        match?.[2] ?? '',
        toText(getField(hook, 'timeout')),
        toText(getField(hook, 'onFailure')),
        match === null ? command : match[3] ?? '',
      ] as const;

      return step === '' ? row : [...row, step] as const;
    }))
  ));
}

function readComponents({ name, directory }: Plugin): Component[] {
  return COMPONENT_KINDS.flatMap((kind) => {
    const path = join(directory, kind);

    return existsSync(path)
      ? readdirSync(path).map((entry) => [name, kind, basename(entry, extname(entry))] as const)
      : [];
  });
}

function hasRuntime({ directory }: Plugin): boolean {
  const path = join(directory, RUNTIME);

  return lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() === true
    && readlinkSync(path) === RUNTIME_TARGET;
}

function readDependencies({ name, directory }: Plugin): Dependency[] {
  const listed = getField(readJson(join(directory, MANIFEST)), 'dependencies');

  return toArray(listed).map((dependency) => [name, toText(dependency)] as const);
}

// The first cycle a depth-first walk from each plugin in order meets.
function findCycle(dependencies: readonly Dependency[]): readonly string[] {
  const walk = (path: readonly string[]): readonly string[] => {
    const last = path.at(-1);
    const next = dependencies.filter(([plugin]) => plugin === last).map(([, to]) => to);

    for (const to of next) {
      if (path.includes(to)) {
        return [...path.slice(path.indexOf(to)), to];
      }

      const cycle = walk([...path, to]);

      if (cycle.length > 0) {
        return cycle;
      }
    }

    return [];
  };

  for (const [plugin] of dependencies) {
    const cycle = walk([plugin]);

    if (cycle.length > 0) {
      return cycle;
    }
  }

  return [];
}

// Field by field, by code unit, so the order holds on every machine; a field
// one row leaves out sorts as ''.
function compareRows(
  left: readonly (string | undefined)[],
  right: readonly (string | undefined)[],
): number {
  const [longer, shorter] = left.length < right.length ? [right, left] : [left, right];
  const index = longer.findIndex((field, at) => field !== shorter[at]);
  const [a = '', b = ''] = index === -1 ? [] : [left[index], right[index]];

  return a < b ? -1 : Number(a > b);
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

// A string as it is, nothing as '', and any other value as its JSON.
function toText(value: unknown): string {
  if (value === undefined) {
    return '';
  }

  return typeof value === 'string' ? value : JSON.stringify(value);
}

function toArray(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function getField(value: unknown, key: string): unknown {
  return isRecord(value) ? value[key] : undefined;
}
