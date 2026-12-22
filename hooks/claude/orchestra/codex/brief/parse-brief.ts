import { existsSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, sep } from 'node:path';
import { getPrintableText } from '../../../../shared/format-message.ts';

export interface Brief {
  readonly use: string;
  readonly access: 'read' | 'web' | 'write';
  readonly folder: string;
  readonly effort: 'low' | 'medium' | 'high' | 'xhigh';
  readonly model: string;
  readonly question: string;
}

type Parsed = { readonly brief: Brief } | { readonly refusal: string };

const HEADER = /^(use|access|folder|effort|model|sealed):(.*)$/u;

export function parseBrief(text: string, projectRoot: string): Parsed {
  const lines = text.split(/\r?\n/u);
  const headers = new Map<string, string>();
  let duplicate: string | undefined;
  let index = 0;

  for (const line of lines) {
    const [, key, word] = HEADER.exec(line) ?? [];

    if (key === undefined || word === undefined) {
      break;
    }

    if (headers.has(key)) {
      duplicate = key;
    }

    headers.set(key, word.trim());
    index++;

    if (key === 'sealed') {
      break;
    }
  }

  const sealed = headers.get('sealed');
  const use = headers.get('use') ?? 'other';
  const access = headers.get('access') ?? 'read';
  const effort = headers.get('effort') ?? 'high';
  const model = headers.get('model') ?? 'gpt-6.3-astra';
  const folder = headers.get('folder') ?? projectRoot;
  const plain = lines.slice(index).join('\n').trim();

  function refuse(key: string, reason: string): Parsed {
    const word = headers.get(key);
    const detail = sealed === undefined && word !== undefined
      ? `: ${ getPrintableText(word) }` : '';

    return { refusal: `${ key }${ detail } - ${ reason }` };
  }

  if (duplicate !== undefined) {
    return refuse(duplicate, 'give the line once');
  }

  if (!/^[a-z][a-z0-9-]{0,39}$/u.test(use)) {
    return refuse('use', 'give a lowercase name of up to 40 characters');
  }

  if (access !== 'web' && access !== 'read' && access !== 'write') {
    return refuse('access', 'give read, web or write');
  }

  if (effort !== 'low' && effort !== 'medium' && effort !== 'high' && effort !== 'xhigh') {
    return refuse('effort', 'give low, medium, high or xhigh');
  }

  if (!/^gpt-[a-z0-9.-]+$/u.test(model)) {
    return refuse('model', 'give a gpt- model');
  }

  if (access === 'web' && headers.has('folder')) {
    return refuse('folder', 'leave it out for web access');
  }

  try {
    if (!isAbsolute(folder) || !statSync(folder).isDirectory()) {
      return refuse('folder', 'give an absolute directory');
    }

    if (access === 'write' && !isOwnCheckout(folder, projectRoot)) {
      return refuse('folder', 'give the root of a worktree of its own for write access');
    }
  } catch {
    return refuse('folder', 'give a directory that exists');
  }

  if (sealed !== undefined && (plain !== '' || !/^(?:[0-9a-f]{4})+$/u.test(sealed))) {
    return refuse('sealed', 'give only the question in groups of four lowercase hex digits');
  }

  const question = sealed === undefined ? plain : sealed.replace(/[0-9a-f]{4}/gu,
    (unit) => String.fromCharCode(Number(`0x${ unit }`)));

  if (question.trim() === '') {
    return refuse(sealed === undefined ? 'question' : 'sealed', 'give a question');
  }

  return { brief: { use, access, effort, model, folder, question } };
}

// Codex writes everywhere under the folder, so it is the root of a checkout
// that neither is nor holds the project, as a home folder would.
function isOwnCheckout(folder: string, projectRoot: string): boolean {
  const root = realpathSync(folder);

  return existsSync(join(root, '.git')) && !`${ realpathSync(projectRoot) }${ sep }`
    .startsWith(root.endsWith(sep) ? root : `${ root }${ sep }`);
}
