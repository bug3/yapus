import { isRecord } from '../../../../shared/is-record.ts';

// What a Write call says of the agent that makes it and the file it writes.
export interface Call {
  // The agent type of the subagent that makes the call; undefined for a call
  // of the main agent, whose payload names none.
  readonly agentType: string | undefined;
  // As the call carries it.
  readonly filePath: string;
}

export type Parsed =
  | { readonly kind: 'call'; readonly call: Call }
  | { readonly kind: 'failure'; readonly reason: string };

// The agent and the file of a PreToolUse payload, or why the text names
// none.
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

  const { agent_type: agentType, tool_input: toolInput } = payload;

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

  return { kind: 'call', call: { agentType, filePath } };
}

function makeFailure(reason: string): Parsed {
  return { kind: 'failure', reason };
}
