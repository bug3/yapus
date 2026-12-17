import capabilities from './capabilities.json' with { type: 'json' };

// Effort is a ceiling. The parent still sets the permitted upper bound.
// A timeout covers one job including any single follow-up turn.
export const roles = capabilities;

export type Role = keyof typeof roles;

export function isRole(name: unknown): name is Role {
  return typeof name === 'string' && Object.hasOwn(roles, name);
}
