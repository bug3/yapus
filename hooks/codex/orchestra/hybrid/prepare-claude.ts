import { field } from '../../../shared/files/read-record.ts';
import { hashText } from '../../../shared/files/hash-text.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import { hasPublicQuestion } from '../../contextus/research/dive-store.ts';
import { isPrivatePath } from '../review/is-private-path.ts';
import { readChange, type Change } from '../review/read-change.ts';
import type { Invocation } from '../register.ts';
import { sources, type Snapshot } from '../roles/sources.ts';
import { isUse, type Use, uses } from './uses.ts';

const MAX_BRIEF = 8000;
const PRIVATE = /(?:^|\/)(?:\.ssh|\.aws|\.gnupg|\.claude|\.codex|\.yapus(?!\/plans\/)|\.npmrc|\.netrc|\.envrc|id_rsa|id_ed25519|credentials(?:\.json)?)(?:\/|$)|\.(?:p12|pfx)$/iu;

interface Task {
  readonly use: Use;
  readonly input: string;
  readonly change: Change;
  readonly files?: Snapshot['files'];
}

function material(request: Invocation, use: Use): Change | Snapshot {
  const { initial, args, env } = request;

  if (use === 'deep-dive') {
    if (args.paths !== undefined || args.base !== undefined) {
      throw new Error('Give Claude a public question without project paths or a base');
    }

    if (!hasPublicQuestion(request.runtime, initial, field(args, 'criteria'))) {
      throw new Error('Use an exact public web question from a Contextus dive in this session');
    }
  } else if (use === 'bug-hunt') {
    if (args.paths !== undefined) {
      throw new Error('Claude bug-hunt reads the whole diff. Omit paths');
    }

    return readChange(initial, env, typeof args.base === 'string' ? args.base : undefined);
  } else if (args.paths !== undefined || use === 'hands') {
    return sources(projectIdentity(initial, env).directory, args.paths, use === 'hands');
  }

  return { paths: [], text: '', tree: hashText('') };
}

// No model-chosen directory, credential files, command or session transcript is a source.
export function prepareClaude(request: Invocation): Task {
  const { args } = request;
  const { use } = args;
  const criteria = field(args, 'criteria');

  if (!isUse(use) || args.depth === 'quick' || criteria.trim() === ''
    || criteria.length > MAX_BRIEF || args.command !== undefined
    || (args.base !== undefined && use !== 'bug-hunt')) {
    throw new Error('Select a Claude use and a brief of up to 8000 characters without a command');
  }

  const change = material(request, use);

  if (change.paths.some((path) => isPrivatePath(path) || PRIVATE.test(path))) {
    throw new Error('Do not send private state or credential files to Claude');
  }

  const input = JSON.stringify({ use, task: uses[use], criteria,
    ...change.text === '' ? {} : { sources: change.text } });

  return { use, change, input, ...'files' in change ? { files: change.files } : {} };
}
