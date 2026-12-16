import { join } from 'node:path';

// Recognise a small language. Never run a shell to resolve the rest.
const WORD = /(?:[^\s"'\\;&|<>()$`*?[\]{}~!#]+|'[^']*'|"[^"\\$`]*"|\\[ '"\\])+/y;
const READ = ['cat', 'head', 'tail', 'sed', 'rg'] as const;

export function shellPaths(command: string): string[] | undefined {
  if (command.length > 16384 || /[\r\n]/.test(command)) {
    return undefined;
  }

  const cd = /^cd\s+('([^']+)'|"([^"$`]+)"|[\w./-]+)\s*&&\s*/.exec(command.trim());
  const prefix = cd?.[2] ?? cd?.[3] ?? cd?.[1] ?? '';
  const tokens = words(command.trim().slice(cd?.[0].length ?? 0));

  if (tokens === undefined) {
    return undefined;
  }

  const [name, ...args] = tokens;

  if (!READ.some((tool) => tool === name) || name === undefined) {
    return undefined;
  }

  const paths = operands(name, args);

  if (paths === undefined || paths.length === 0
    || paths.some((path) => path === '-' || path === ''
      || (prefix !== '' && path.startsWith('/')))) {
    return undefined;
  }

  return paths.map((path) => prefix === '' ? path : join(prefix, path));
}

function words(command: string): string[] | undefined {
  const tokens: string[] = [];
  let cursor = 0;

  while (cursor < command.length) {
    WORD.lastIndex = cursor;

    const match = WORD.exec(command);

    if (match === null) {
      return undefined;
    }

    tokens.push(match[0].replace(/'([^']*)'|"([^"]*)"|\\(.)/g, '$1$2$3'));
    cursor = WORD.lastIndex;

    if (cursor < command.length && !/\s/.test(command[cursor] ?? '')) {
      return undefined;
    }

    while (/\s/.test(command[cursor] ?? '')) {
      cursor++;
    }
  }

  return tokens;
}

function operands(tool: string, args: readonly string[]): readonly string[] | undefined {
  let index = 0;
  let hasPattern = false;

  while (args[index]?.startsWith('-') === true) {
    const flag = args[index++];

    if (flag === '--') {
      break;
    }

    if (tool === 'sed' && flag === '-n') {
      continue;
    }

    if (tool === 'rg' && flag === '-e') {
      index++;
      hasPattern = true;
      continue;
    }

    if ((tool === 'head' || tool === 'tail') && (flag === '-n' || flag === '-c')
      && /^[+-]?\d+$/.test(args[index] ?? '')) {
      index++;
      continue;
    }

    if (!allowedFlag(tool, flag ?? '')) {
      return undefined;
    }
  }

  if (tool === 'sed' && !/^(?:\d+|\$)(?:,(?:\d+|\$))?p$/.test(args[index++] ?? '')) {
    return undefined;
  }

  if (tool === 'rg' && !hasPattern) {
    index++;
  }

  return args.slice(index);
}

function allowedFlag(tool: string, flag: string): boolean {
  if (tool === 'rg') {
    return /^-[inFwSHlN]+$/.test(flag) || ['--line-number', '--fixed-strings'].includes(flag);
  }

  if (tool === 'cat') {
    return /^-[benstuv]+$/.test(flag);
  }

  return (tool === 'head' || tool === 'tail') && /^-(?:[nc])?\d+$/.test(flag);
}
