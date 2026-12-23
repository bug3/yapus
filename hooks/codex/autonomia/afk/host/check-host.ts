import type { Handover } from '../../../../shared/afk/parse-handover.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import type { Hook } from '../../../session/read-hook.ts';
import { findClaudeRun } from './find-claude-run.ts';
import type { Account } from './read-account.ts';
import { readTranscript } from './read-transcript.ts';

// A start carries the sandbox for the notice and the account it bills.
// The account may be unknown only when paid steps are allowed.
export type HostCheck =
  | { readonly kind: 'pass'; readonly billing: Account; readonly sandbox: string }
  | { readonly kind: 'refuse'; readonly reason: string };

type Start = Extract<Handover, { readonly kind: 'start' }>;

const SUBSCRIPTION = 'chatgpt';
const UNWRITABLE = 'read-only';
const NEVER_ASKS = 'never';
const APPROVALS: readonly string[] = ['on-request', NEVER_ASKS, 'granular'];
const UNKNOWN = 'unknown';
const NOT_STARTED = '$autonomia:afk does not start';
const PAID_WAY = 'sign in with ChatGPT, or allow paid steps with --api-steps <n>';

// Whether the session of the hook may start the handover's run now: refused
// with no readable turn context, under an unsupported approval policy or in the
// sandbox read-only when no approval is asked, where the run can write
// nothing; while a Claude Code run is active in the repository the run would
// work in; or, with no paid step allowed, on an account other than a ChatGPT
// sign-in or one that cannot be read. The account is read last, as the read
// starts a Codex server.
export async function checkHost(
  hook: Hook,
  handover: Start,
  readAccount: () => Promise<Account>,
): Promise<HostCheck> {
  const context = readTranscript(hook.input.transcript_path);

  if (context === undefined) {
    return refuse('this session\'s sandbox cannot be read from its transcript, so the run\'s '
      + 'writes cannot be bounded; start a new session, then type $autonomia:afk again');
  }

  if (!APPROVALS.includes(context.approvalPolicy)) {
    return refuse(`the approval policy is ${ context.approvalPolicy }, which a run does not `
      + 'support; start Codex with the approval policy on-request, then type $autonomia:afk '
      + 'again');
  }

  if (context.sandbox === UNWRITABLE && context.approvalPolicy === NEVER_ASKS) {
    return refuse(`the sandbox is ${ UNWRITABLE } under the approval policy ${ NEVER_ASKS }, so `
      + 'the run can write neither its finish list nor its work; start Codex with --sandbox '
      + 'workspace-write, then type $autonomia:afk again');
  }

  // A run works in the repository its session was opened in, wherever the
  // session's cwd is now.
  const claude = findClaudeRun(hook.initial, hook.env, new Date().toISOString());

  if (claude !== undefined) {
    return refuse(`the Claude Code /afk run of session ${ claude.session } is active in this `
      + `repository until ${ claude.deadline }; type /afk off in that session first`);
  }

  let billing: Account;

  try {
    billing = await readAccount();
  } catch (error) {
    if (handover.apiSteps === 0) {
      return refuse(`the account cannot be read (${ getFirstLine(error) }), so the run's steps `
        + `can be billed; ${ PAID_WAY }`);
    }

    billing = UNKNOWN;
  }

  return billing === SUBSCRIPTION || handover.apiSteps > 0
    ? { kind: 'pass', billing, sandbox: context.sandbox }
    : refuse(`the account is ${ billing }, not a ChatGPT sign-in, so the run's steps can be `
      + `billed; ${ PAID_WAY }`);
}

function refuse(detail: string): HostCheck {
  return { kind: 'refuse', reason: `${ NOT_STARTED }: ${ detail }` };
}
