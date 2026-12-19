import { getExclusionPath } from '../../../shared/exclusion/get-exclusion-path.ts';
import type { Exclusion } from '../../../shared/exclusion/get-exclusion.ts';
import { getHooksPath } from '../../../shared/hooks-path/get-hooks-path.ts';
import { hasInjectedHooksPath } from '../../../shared/hooks-path/has-injected-hooks-path.ts';
import { isRecord } from '../../../shared/is-record.ts';
import type { Plugin } from '../../../shared/ordo/read-plugin.ts';

// The exclusion lines after their placeholder, each on one line to be found whole.
const EXCLUDED_TAIL =
  " is in ~/.claude/yapus/ordo/excluded.json, so the ordo standards, the git checks, the dashes check and orchestra's gh form checks do not apply here; run /ordo:include when the person asks.";
const INVALID_TAIL =
  '; ordo stays on in every project until the person fixes the file by hand.';
const EXCLUDES_KEY = 'claudeMdExcludes';
// The pattern /ordo:exclude writes, which keeps the standards from loading
// under any Claude Code configuration directory.
const STANDARDS_PATTERN = '**/rules/yapus/ordo/**';

// The project's local Claude settings, read only in an excluded project:
// the text undefined when the file is missing.
export interface ProjectSettings {
  readonly path: string;
  readonly text: string | undefined;
}

export interface State {
  readonly exclusion: Exclusion;
  readonly settings: ProjectSettings | undefined;
  readonly plugin: Plugin;
  readonly stamp: string | undefined;
  readonly home: string;
  readonly globalHooksPath: string | undefined;
  readonly env: NodeJS.ProcessEnv;
  // The install's refusal of the configuration directory, which every command
  // this hook names would print, or undefined when it is accepted.
  readonly configLine: string | undefined;
  readonly rulesDirectory: string;
  // Each regular .md file of the rules directory by name with its text, or
  // undefined when the directory is missing.
  readonly rules: ReadonlyMap<string, string> | undefined;
}

// The one line the main agent should see, or undefined when all is in
// order. The exclusion list comes before the state of the machine: in a
// listed project ordo does nothing, and this hook is where a broken list shows.
export function getLine(state: State): string | undefined {
  const {
    exclusion, settings, plugin, stamp, home, globalHooksPath, env, configLine,
  } = state;
  const pluginVersion = plugin.version;
  const ownHooksPath = getHooksPath(home);

  if (exclusion.kind === 'excluded') {
    const settingsLine = settings === undefined ? undefined : getSettingsLine(settings);

    if (settingsLine !== undefined) {
      return settingsLine;
    }

    const tail = getExclusionPath(home).endsWith('/.yapus/ordo/excluded.json')
      ? EXCLUDED_TAIL.replace('.claude/yapus/', '.yapus/') : EXCLUDED_TAIL;

    return `yapus ordo is off in this project: ${ exclusion.root }${ tail }`;
  }

  if (exclusion.kind === 'invalid') {
    return `yapus ordo: ${ exclusion.violation }${ INVALID_TAIL }`;
  }

  if (configLine !== undefined) {
    return configLine;
  }

  if (stamp === undefined) {
    return 'yapus ordo is not installed on this machine;'
      + ' tell the person, and run /ordo:machine when they ask.';
  }

  if (globalHooksPath !== undefined && globalHooksPath !== ownHooksPath) {
    return `yapus ordo: the global core.hooksPath is ${ globalHooksPath }, not its own;`
      + ' resolve it by hand.';
  }

  if (hasInjectedHooksPath(env)) {
    return 'yapus ordo: GIT_CONFIG_* sets core.hooksPath in this session;'
      + ' retire that injection by hand.';
  }

  if (stamp !== pluginVersion) {
    return `yapus ordo ${ stamp } is installed, the plugin is ${ pluginVersion };`
      + ' tell the person, and run /ordo:upgrade when they ask.';
  }

  if (globalHooksPath === undefined) {
    return 'yapus ordo: the global core.hooksPath is unset;'
      + ' tell the person, and run /ordo:upgrade when they ask.';
  }

  return getRulesLine(state);
}

// The line of an excluded project whose settings would let the standards
// load, or undefined when they hold the pattern. Settings that are JSON but
// hold no array of excludes lack the pattern.
function getSettingsLine({ path, text }: ProjectSettings): string | undefined {
  let settings: unknown;

  try {
    settings = text === undefined ? {} : JSON.parse(text);
  } catch {
    return `yapus ordo: this project is excluded, but ${ path } is not valid JSON;`
      + ' the person fixes it by hand, then runs /ordo:exclude.';
  }

  const excludes = isRecord(settings) ? settings[EXCLUDES_KEY] : undefined;

  if (Array.isArray(excludes) && excludes.includes(STANDARDS_PATTERN)) {
    return undefined;
  }

  return `yapus ordo: this project is excluded, but ${ path } lacks ${ STANDARDS_PATTERN },`
    + ' so the standards may load here; tell the person, and run /ordo:exclude when they ask.';
}

// The line of a profile whose rules directory is not what the install would
// write: missing, a standard missing or changed, or another .md file left
// over, which an upgrade removes; undefined when it matches.
function getRulesLine({ plugin, rulesDirectory, rules }: State): string | undefined {
  if (rules === undefined) {
    return `yapus ordo: this Claude Code profile has no standards in ${ rulesDirectory };`
      + ' tell the person, and run /ordo:upgrade when they ask.';
  }

  const standards = new Map(plugin.rules.map(({ fileName, text }) => [fileName, text]));
  const missing = [...standards.keys()].filter((fileName) => !rules.has(fileName));
  const changed = [...standards]
    .filter(([fileName, text]) => rules.has(fileName) && rules.get(fileName) !== text)
    .map(([fileName]) => fileName);
  const leftOver = [...rules.keys()].filter((fileName) => !standards.has(fileName)).sort();
  const parts: readonly (readonly [string, readonly string[]])[] = [
    ['missing', missing],
    ['changed', changed],
    ['left over', leftOver],
  ];
  const named = parts
    .filter(([, fileNames]) => fileNames.length > 0)
    .map(([label, fileNames]) => `${ label } ${ fileNames.join(' ') }`);

  if (named.length === 0) {
    return undefined;
  }

  return `yapus ordo: ${ rulesDirectory } differs from the standards of ordo ${ plugin.version }:`
    + ` ${ named.join(', ') }; tell the person, and run /ordo:upgrade when they ask,`
    + ' which rewrites the folder; a file the person changed and wants to keep goes outside'
    + ' rules/ first.';
}
