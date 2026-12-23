import uses from './uses.json' with { type: 'json' };

export { uses };

export type Use = keyof typeof uses;

export function isUse(use: unknown): use is Use {
  return typeof use === 'string' && Object.hasOwn(uses, use);
}
