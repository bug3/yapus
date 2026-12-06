import { isRecord } from '../../../shared/is-record.ts';

// What a Write call says of the agent that makes it and the file it writes.
export interface Call {
  // The agent type of the subagent that makes the call; undefined for a call
  // of the main agent, whose payload names none.
  readonly agentType: string | undefined;
  // As the call carries it.
  readonly filePath: string;
  // The session's working directory as the call carries it; undefined when
  // the payload holds no string there.
  readonly cwd: string | undefined;
}

export type Parsed =
  | { readonly kind: 'call'; readonly call: Call }
  | { readonly kind: 'failure'; readonly reason: string };

// The agent, the file and the working directory of a PreToolUse payload, or
// why the text names no agent or file.
export function parseCall(stdinText: string): Parsed {
  let payload: unknown;

  try {
    payload = JSON.parse(stdinText);
  } catch {
    return makeFailure('stdin is not JSON');
  }

  if (!isRecord(payload)) {
    return makeFailure('stdin is not a JSON object');
  }

  const { agent_type: agentType, tool_input: toolInput, cwd } = payload;

  if (agentType !== undefined && typeof agentType !== 'string') {
    return makeFailure('agent_type is not a string');
  }

  if (!isRecord(toolInput)) {
    return makeFailure('tool_input is not a JSON object');
  }

  const { file_path: filePath } = toolInput;

  if (typeof filePath !== 'string') {
    return makeFailure('tool_input.file_path is not a string');
  }

  return {
    kind: 'call',
    call: { agentType, filePath, cwd: typeof cwd === 'string' ? cwd : undefined },
  };
}

function makeFailure(reason: string): Parsed {
  return { kind: 'failure', reason };
}
