import { join } from 'node:path';

// Recognise a small language. Never run a shell to resolve the rest.
const TOKEN = /&&|[ \t]+|(?:[^ \t"'\\;&|<>()$`*?[\]{}~!#]+|'[^']*'|"[^"\\$`]*"|\\[ '"\\])+/gy;
const READ = ['cat', 'head', 'tail', 'sed', 'rg'] as const;

export function shellPaths(command: string): string[] | undefined {
  if (command.length > 16384 || command.includes('\0') || /[\r\n]/.test(command)) {
    return undefined;
  }

  const chain = commands(command);

  if (chain === undefined) {
    return undefined;
  }

  const cd = chain[0]?.[0] === 'cd' ? chain.shift() : undefined;
  const prefix = cd?.[1] ?? '';

  // zsh resolves +N through its directory stack even when the operand was quoted.
  if (cd !== undefined && (cd.length !== 2 || prefix === '' || prefix.startsWith('-')
    || /^\+\d+$/.test(prefix))) {
    return undefined;
  }

  const reads = chain.map(readPaths);

  if (!reads.every((read) => read !== undefined)) {
    return undefined;
  }

  const paths = reads.flat();

  if (paths.length === 0 || paths.some((path) => path === '-' || path === ''
    || (prefix !== '' && path.startsWith('/')))) {
    return undefined;
  }

  return paths.map((path) => prefix === '' ? path : join(prefix, path));
}

function readPaths([name, ...args]: readonly string[]): readonly string[] | undefined {
  if (name === 'echo') {
    return [];
  }

  if (name === undefined || !READ.some((tool) => tool === name)) {
    return undefined;
  }

  const paths = operands(name, args);

  return paths?.length === 0 ? undefined : paths;
}

function commands(command: string): string[][] | undefined {
  const tokens = command.match(TOKEN);

  // Sticky matches can stop early. A leading unquoted '=' invokes zsh path lookup.
  if (tokens?.join('') !== command || tokens.some((token) => token.startsWith('='))) {
    return undefined;
  }

  return tokens.reduce<string[][]>((chain, token) => {
    if (token === '&&') {
      chain.push([]);
    } else if (!/^[ \t]/.test(token)) {
      chain.at(-1)?.push(token.replace(/'([^']*)'|"([^"]*)"|\\(.)/g, '$1$2$3'));
    }

    return chain;
  }, [[]]);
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
