import capabilities from './capabilities.json' with { type: 'json' };

// The model and effort always come from the verified calling thread. Each
// timeout bounds one job, including a single shortening turn where needed.
export const roles = capabilities;

export type Role = keyof typeof roles;

export function isRole(name: unknown): name is Role {
  return typeof name === 'string' && Object.hasOwn(roles, name);
}
