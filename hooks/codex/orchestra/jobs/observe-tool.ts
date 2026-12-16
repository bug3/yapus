import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { type Fields, field, readRecord } from '../../../shared/files/read-record.ts';
import { writeRecord } from '../../../shared/files/write-record.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import { treeStamp } from '../../../shared/history/tree-stamp.ts';
import { isRecord } from '../../../shared/is-record.ts';
import type { Hook } from '../../session/read-hook.ts';
import type { Invocation } from '../register.ts';
import { readChange } from '../review/read-change.ts';
import { snapshot } from './ledger.ts';

function reference(directory: string, call: string): string {
  return join(directory, 'tools', createHash('sha256').update(call).digest('hex'));
}

export function observeTool(hook: Hook): void {
  const { input, runtime, initial, env } = hook;
  const { tool_name: tool, tool_input: args, tool_response: response } = input;
  const directory = join(runtime, 'orchestra');

  if (typeof tool === 'string' && tool.startsWith('mcp__')
    && !tool.startsWith('mcp__yapus_orchestra__') && isRecord(response)
    && typeof input.tool_use_id === 'string') {
    const call = input.tool_use_id;

    writeRecord(reference(directory, call), {
      tool, call, status: response.isError === true ? 'failed' : 'returned',
    });
  }

  if (tool !== 'apply_patch' || !isRecord(args) || typeof args.command !== 'string'
    || typeof response !== 'string' || !response.startsWith('Exit code: 0\n')) {
    return;
  }

  const matched = snapshot(directory).jobs.filter((job) => job.verdict === 'PROPOSAL'
    && job.text === args.command && job.state === 'completed');

  if (matched.length === 1) {
    try {
      const { tree } = readChange(initial, env);

      writeRecord(join(directory, 'author.json'), { tree, id: matched[0]?.id });
    } catch {
      // A partial diff cannot prove who wrote the reviewed code.
    }
  }
}

export function author(directory: string, tree: string): { author?: string } {
  const path = join(directory, 'author.json');

  if (!existsSync(path)) {
    return {};
  }

  const record = readRecord(path);

  return record.tree === tree && typeof record.id === 'string' ? { author: record.id } : {};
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

    if (proof.command !== field(args, 'command') || proof.tree !== stamp.digest) {
      throw new Error('Run this exact check in the parent with status run -- and recheck');
    }

    return { role: args.role, ...proof };
  }

  return undefined;
}
