import { resolve } from 'node:path';
import type { Fields } from '../../shared/files/read-record.ts';
import { getVerdict } from '../../shared/gh/get-verdict.ts';
import { isRecord } from '../../shared/is-record.ts';
import type { Hook } from '../session/read-hook.ts';
import { deny } from '../session/run-hook.ts';
import { register } from './register.ts';

export async function checkCommand(hook: Hook): Promise<Fields | undefined> {
  const { input, home, env } = hook;
  const tool = input.tool_input;

  if (hook.event === 'PreToolUse' && input.tool_name === 'Bash' && isRecord(tool)
    && typeof tool.command === 'string' && tool.command.includes('gh')) {
    const cwd = resolve(String(input.cwd), typeof tool.workdir === 'string' ? tool.workdir : '.');
    const verdict = await getVerdict(tool.command, cwd, { home, env });

    if (verdict.kind === 'refuse') {
      return deny(verdict.reason);
    }
  }

  return register(hook);
}
