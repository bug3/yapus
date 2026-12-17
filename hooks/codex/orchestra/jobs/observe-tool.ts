import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { type Fields, field, readRecord } from '../../../shared/files/read-record.ts';
import { writeRecord } from '../../../shared/files/write-record.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import { treeStamp } from '../../../shared/history/tree-stamp.ts';
import { isRecord } from '../../../shared/is-record.ts';
import type { Hook } from '../../session/read-hook.ts';
import { commandDigest } from '../commands/run-check.ts';
import type { Invocation } from '../register.ts';

function reference(directory: string, call: string): string {
  return join(directory, 'tools', createHash('sha256').update(call).digest('hex'));
}

export function observeTool(hook: Hook): void {
  const { input, runtime } = hook;
  const { tool_name: tool, tool_response: response } = input;
  const directory = join(runtime, 'orchestra');

  if (typeof tool === 'string' && tool.startsWith('mcp__')
    && !tool.startsWith('mcp__yapus_orchestra__') && isRecord(response)
    && typeof input.tool_use_id === 'string') {
    const call = input.tool_use_id;

    writeRecord(reference(directory, call), {
      tool, call, status: response.isError === true ? 'failed' : 'returned',
    });
  }
}

export function localAnswer(request: Invocation, directory: string): Fields | undefined {
  const { args, initial, env } = request;

  if (args.role === 'mcp-operator') {
    const call = field(args, 'call');
    const proof = readRecord(reference(directory, call));

    if (proof.call !== call || proof.tool !== field(args, 'tool')) {
      throw new Error('Use the exact approved MCP tool call from this session');
    }

    return { role: args.role, ...proof };
  }

  if (args.role === 'runner') {
    const proof = readRecord(join(directory, 'check.json'));
    const stamp = treeStamp(projectIdentity(initial, env), env);

    // A record without commandDigest predates it and asks for a fresh check.
    if (proof.commandDigest !== commandDigest(field(args, 'command'))
      || proof.tree !== stamp.digest) {
      throw new Error('Run this exact check in the parent with status run -- and recheck');
    }

    return { role: args.role, ...proof };
  }

  return undefined;
}
