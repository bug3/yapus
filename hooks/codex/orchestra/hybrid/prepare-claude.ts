import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { type Fields, field, readRecord } from '../../../shared/files/read-record.ts';
import { hashText } from '../../../shared/files/hash-text.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import { codexStateRoot } from '../../../shared/store/layout/machine-store.ts';
import { readSessionRun } from '../../autonomia/afk/read-session-run.ts';
import { hasPublicQuestion } from '../../contextus/research/dive-store.ts';
import { isPrivatePath } from '../review/is-private-path.ts';
import { type Change, changedPaths, readChange } from '../review/read-change.ts';
import type { Invocation } from '../register.ts';
import { sources, type Snapshot } from '../roles/sources.ts';
import { isUse, type Use, uses } from './uses.ts';

const MAX_BRIEF = 8000;
// A repository shares its instructions as Markdown in four folders of .claude. Everything else
// there can be state, a setting or a login.
const PRIVATE_FOLDER = /(?:^|\/)(?:\.ssh|\.aws|\.gnupg|\.codex|\.claude(?!\/(?:agents|commands|rules|skills)\/.+\.md$)|\.yapus(?!\/plans\/))(?:\/|$)/iu;
const PRIVATE_FILE = /(?:^|\/)(?:\.docker\/config\.json|\.kube\/config|\.npmrc|[._]netrc|\.envrc|\.pypirc|\.pgpass|\.git-credentials|\.htpasswd|id_(?:rsa|dsa|ecdsa|ed25519)(?:_sk)?|\.?credentials(?:\.(?:json|ya?ml|toml|ini))?)(?:\/|$)|\.(?:p12|pfx|jks|keystore)$/iu;

interface Task {
  readonly use: Use;
  readonly input: string;
  readonly change: Change;
  readonly files?: Snapshot['files'];
}

function baseOf({ base }: Fields): string | undefined {
  return typeof base === 'string' ? base : undefined;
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

    return readChange(initial, env, baseOf(args));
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

  // The finish of a slice takes the work of a finisher alone, and AFK reads a job that names a
  // slice as the launch of that slice.
  if (args.slice !== undefined) {
    throw new Error('Leave the slice out of a Claude task. A plan slice goes to a finisher');
  }

  // Before a file or the diff is read, so the refusal names every one of them, a binary key
  // store included.
  const named = use === 'bug-hunt' ? changedPaths(request.initial, request.env, baseOf(args))
    : args.paths;

  refusePrivate(Array.isArray(named) ? named : []);

  const change = material(request, use);

  if (change.paths.length > 0) {
    const run = readSessionRun(codexStateRoot(request.env), request.session);
    const path = join(request.runtime, 'autonomia/claude', hashText(request.call));
    const proof = existsSync(path) ? readRecord(path) : undefined;
    const tree = use === 'bug-hunt' ? change.tree : hashText(JSON.stringify(change.paths));

    if ((run.kind === 'active' || proof !== undefined)
      && (run.kind !== 'active' || proof?.runId !== run.run.runId || proof.tree !== tree)) {
      throw new Error('The AFK guard did not verify these sources. Start a new Claude task');
    }
  }

  refusePrivate(change.paths);

  const input = JSON.stringify({ use, task: uses[use], criteria,
    ...change.text === '' ? {} : { sources: change.text } });

  return { use, change, input, ...'files' in change ? { files: change.files } : {} };
}

function refusePrivate(paths: readonly unknown[]): void {
  const held = paths.filter((path) => typeof path === 'string'
    && (isPrivatePath(path) || PRIVATE_FOLDER.test(path) || PRIVATE_FILE.test(path)));

  if (held.length > 0) {
    throw new Error(`Do not send private state or credential files to Claude: ${
      held.join(', ') }`);
  }
}
