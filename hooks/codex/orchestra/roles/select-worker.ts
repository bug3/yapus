import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { field, readRecord } from '../../../shared/files/read-record.ts';
import { isRecord } from '../../../shared/is-record.ts';
import { getSettingPath, type Leaf } from '../../../shared/settings/resolve-setting.ts';
import { codexStateRoot } from '../../../shared/store/layout/machine-store.ts';
import type { Invocation } from '../register.ts';
import defaults from './default-models.json' with { type: 'json' };
import { isRole, type Role, roles } from './roles.ts';

// The person's choice of model and effort for each worker role.
export const ROLES: Leaf = { plugin: 'orchestra', name: 'codex-roles.json' };

const EFFORTS: readonly string[] = [
  'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent',
];

// An unknown or usage-based plan cannot attest subscription access for a model override.
const SUBSCRIPTIONS: readonly string[] = [
  'go', 'plus', 'pro', 'prolite', 'promax', 'team', 'business', 'self_serve_business_prolite',
  'enterprise', 'edu', 'edu_plus', 'edu_pro',
];

export interface Selection {
  readonly model: string;
  readonly effort: string;
  // A personal entry matching the shipped model must still fail if it is unavailable.
  readonly source?: 'default';
}

type Choices = Readonly<Partial<Record<Role, Selection>>>;
const DEFAULTS: Readonly<Record<string, Choices>> = defaults;

interface Preferences {
  readonly profile: string;
  readonly parent: string;
  readonly defaults: boolean;
  readonly roles: Choices;
}

function rank(effort: string): number {
  const position = EFFORTS.indexOf(effort);

  if (position < 0) {
    throw new Error('Unknown effort or a role without a managed worker');
  }

  return position;
}

// Only the personal settings store can override the shipped choices.
export function rolePreferences(env: NodeJS.ProcessEnv): Preferences | undefined {
  const path = getSettingPath(codexStateRoot(env), ROLES);
  const info = lstatSync(path, { throwIfNoEntry: false });

  if (info === undefined) {
    return undefined;
  }

  const owner = process.getuid?.();

  if (owner === undefined) {
    throw new Error(`The owner of ${ path } cannot be read on this platform. `
      + 'Remove the file to use the default worker models');
  }

  if (!info.isFile() || realpathSync(path) !== path
    || info.uid !== owner || (info.mode & 0o077) !== 0) {
    throw new Error('Check the path and permissions of the Codex role settings');
  }

  const saved = readRecord(path);
  const profile = field(saved, 'profile');
  const parent = field(saved, 'parent');

  if (saved.format !== 1 || !isAbsolute(profile) || !isRecord(saved.roles)
    || (saved.defaults !== undefined && typeof saved.defaults !== 'boolean')) {
    throw new Error('Check the Codex role settings format');
  }

  const choices: Partial<Record<Role, Selection>> = {};

  for (const [role, entry] of Object.entries(saved.roles)) {
    if (!isRole(role) || !isRecord(entry) || typeof entry.model !== 'string'
      || !/^[a-zA-Z0-9][-a-zA-Z0-9._]{0,99}$/.test(entry.model)
      || typeof entry.effort !== 'string' || rank(entry.effort) > rank(roles[role].maxEffort)) {
      throw new Error('Check the model and effort selected for each worker role');
    }

    choices[role] = { model: entry.model, effort: entry.effort };
  }

  return { parent, profile, roles: choices, defaults: saved.defaults ?? true };
}

export function selectWorker(
  parent: Pick<Invocation, 'model' | 'effort' | 'profile' | 'env'>,
  role: Role,
): Selection {
  const { model, effort, profile, env } = parent;
  const ceiling = roles[role].maxEffort;

  // A parent tool has no separate reasoning turn.
  if (roles[role].mode === 'parent-tool') {
    return { model, effort: ceiling };
  }

  const inherited = rank(effort) <= rank(ceiling) ? effort : ceiling;
  const preferences = rolePreferences(env);

  // The session's profile is recorded by its real path; a missing profile never matches.
  if (preferences?.parent === model && existsSync(preferences.profile)
    && realpathSync(preferences.profile) === profile) {
    const choice = preferences.roles[role];

    if (choice !== undefined && rank(choice.effort) <= rank(effort)) {
      return choice;
    }

    if (!preferences.defaults) {
      return { model, effort: inherited };
    }
  }

  const shipped = DEFAULTS[model]?.[role];

  if (shipped === undefined) {
    return { model, effort: inherited };
  }

  return {
    model: shipped.model, source: 'default',
    effort: rank(shipped.effort) <= rank(inherited) ? shipped.effort : inherited,
  };
}

export function verifyAccount(provider: string, account: unknown): void {
  if (provider !== 'openai' || !isRecord(account) || account.type !== 'chatgpt'
    || typeof account.planType !== 'string' || !SUBSCRIPTIONS.includes(account.planType)) {
    throw new Error('A different role model requires a verified ChatGPT subscription');
  }
}
