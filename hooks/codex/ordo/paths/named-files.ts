import { statSync } from 'node:fs';
import { resolve } from 'node:path';

const MAX_CHARACTERS = 16384;
// The words after which a command goes on in the directory they are followed by.
const ENTERS = ['cd', '-C'] as const;

// The absolute paths of the existing files that a command names, from the directory it starts
// in and those it enters. The command is split into words, never parsed or run, so a word that
// is no operand can name a file too: use the answer to add rules, never to judge the command.
export function namedFiles(command: string, start: string): string[] {
  const words = command.slice(0, MAX_CHARACTERS).split(/[\s"'`;|&<>()=:\\]+/)
    .filter((word) => word !== '').flatMap(alternatives);
  const files = new Set<string>();
  let directory = start;

  // A subshell and git -C leave the directory again, so a word is also read from the start.
  for (const [index, word] of words.entries()) {
    const kind = ENTERS.some((name) => name === words[index - 1]) ? 'directory' : 'file';
    const path = [directory, start].map((from) => resolve(from, word))
      .find((candidate) => isKind(candidate, kind));

    if (path !== undefined && kind === 'directory') {
      directory = path;
    } else if (path !== undefined) {
      files.add(path);
    }
  }

  return [...files];
}

// A word with its first brace list written out, as the shell would: a/{b,c} is a/b and a/c.
function alternatives(word: string): string[] {
  const [, before = '', list, after = ''] = /^([^{]*)\{([^{}]*)\}(.*)$/s.exec(word) ?? [];

  return list?.split(',').map((part) => before + part + after) ?? [word];
}

// A path that cannot be looked up, such as one too long for a name, is of no kind.
function isKind(path: string, kind: 'file' | 'directory'): boolean {
  try {
    const entry = statSync(path, { throwIfNoEntry: false });

    return kind === 'file' ? entry?.isFile() === true : entry?.isDirectory() === true;
  } catch {
    return false;
  }
}
