// PostToolUse inputs after the person answered a question box, copied from
// the box probe's evidence (Claude Code 2.1.333, the plan's
// probes/box-answer/evidence/{rec,other,own,multi}_r1.txt) with the session
// id, the prompt and tool use ids and every path replaced. The eight answered
// runs differ only in their answers; tool_input repeats tool_response.

export const SESSION_ID = 'a1b2c3d4-0000-4000-8000-000000000001';

export const COLOR = 'Which color should the probe use?';

export const SIZES = 'Which sizes should the probe use?';

export type Answers = Readonly<Record<string, string>>;

export const QUESTIONS = [
  {
    question: COLOR,
    header: 'Color',
    options: [
      { label: 'Red (Recommended)', description: 'The default color' },
      { label: 'Blue', description: 'A second color' },
      { label: 'Green', description: 'A third color' },
    ],
    multiSelect: false,
  },
  {
    question: SIZES,
    header: 'Sizes',
    options: [
      { label: 'Small', description: 'The small size' },
      { label: 'Medium', description: 'The medium size' },
      { label: 'Large', description: 'The large size' },
    ],
    multiSelect: true,
  },
] as const;

// The recorded answers of each answered case.
export const RECOMMENDED: Answers = { [COLOR]: 'Red (Recommended)', [SIZES]: 'Small' };

export const OTHER: Answers = { [COLOR]: 'Blue', [SIZES]: 'Small' };

export const OWN_TEXT: Answers = { [COLOR]: 'Purple', [SIZES]: 'Small' };

export const MULTI_SELECT: Answers = { [COLOR]: 'Red (Recommended)', [SIZES]: 'Small, Large' };

// The tool results of "Chat about this" and Esc, each the toolUseResult of
// the transcript's tool_result line (chat_r1.txt, esc_r1.txt), the chat one
// up to its closing note. Neither fired a hook; a PostToolUse that carried
// one would carry it as this text.
export const CHAT_RESULT = 'Error: The user doesn\'t want to proceed with this tool use. The tool '
  + 'use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). '
  + 'To tell you how to proceed, the user said:\nThe user wants to clarify these questions.\n'
  + '    This means they may have additional information, context or questions for you.\n'
  + '    Take their response into account and then reformulate the questions if appropriate.\n'
  + '    Start by asking them what they would like to clarify.\n\n    Questions asked:\n'
  + '- "Which color should the probe use?"\n  (No answer provided)\n'
  + '- "Which sizes should the probe use?"\n  (No answer provided)';

export const REFUSED_RESULT = 'User rejected tool use';

// The PostToolUse input of a box with the given questions, answers and
// annotations, in the recorded shape. Annotations were {} in every recorded
// run; notes come from the tool's schema, { notes, preview } keyed by the
// question's text.
export function makeBoxInput(
  answers: Answers,
  annotations: Readonly<Record<string, unknown>> = {},
  questions: readonly unknown[] = QUESTIONS,
): string {
  const box = { questions, answers, annotations };

  return makeToolInput(box, box);
}

// The PostToolUse input of an AskUserQuestion call with the tool response
// given.
export function makeToolInput(toolInput: unknown, toolResponse: unknown): string {
  return JSON.stringify({
    session_id: SESSION_ID,
    transcript_path: `/home/person/.claude/projects/-home-person-project/${ SESSION_ID }.jsonl`,
    cwd: '/home/person/project',
    scratchpad_dir: `/tmp/claude/-home-person-project/${ SESSION_ID }/scratchpad`,
    prompt_id: 'a1b2c3d4-0000-4000-8000-000000000002',
    permission_mode: 'bypassPermissions',
    effort: { level: 'medium' },
    hook_event_name: 'PostToolUse',
    tool_name: 'AskUserQuestion',
    tool_input: toolInput,
    tool_response: toolResponse,
    tool_use_id: 'toolu_01AAAAAAAAAAAAAAAAAAAAAA',
    duration_ms: 2,
  });
}
