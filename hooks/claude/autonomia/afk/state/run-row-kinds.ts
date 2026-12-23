// The kinds of row a run's record.jsonl holds, each tagged in its kind field.
export const runRowKinds = [
  'revision',
  'question',
  'decision',
  'skip',
  'refuse',
  'hold',
  'backup',
  'judge',
  'judge-agent',
  'verdict',
  'api-step',
  'ask',
  'reply',
  'check',
  'direction',
  'limit',
] as const;

export type RunRowKind = (typeof runRowKinds)[number];

// What every row of a run's record.jsonl carries: its number in the record,
// from 1, and its ISO time.
interface Base {
  readonly n: number;
  readonly time: string;
}

// A change of finish.json, with the hash of the new file, why, and the new
// file's whole text, which a row written by an older version lacks.
export interface RevisionRow extends Base {
  readonly kind: 'revision';
  readonly hash: string;
  readonly reason: string;
  readonly list?: string;
}

// A question the door refused, with the labels of its options.
export interface QuestionRow extends Base {
  readonly kind: 'question';
  readonly text: string;
  readonly options: readonly string[];
}

// What a decision followed: the model's own recommendation, the agreement
// agreed with the person, the plan, the project, or past decisions of the
// person's decision record.
export const decisionSources = [
  'recommendation',
  'agreement',
  'plan',
  'project',
  'precedent',
] as const;

type DecisionSourceName = (typeof decisionSources)[number];

// A decision's source, with the ids in the person's decision record of the
// past decisions it followed.
export type DecisionSource =
  | { readonly source: Exclude<DecisionSourceName, 'precedent'> }
  | { readonly source: 'precedent'; readonly precedents: readonly string[] };

// A decision's fields but its source.
export interface DecisionTerms {
  readonly question?: number;
  readonly subject: string;
  readonly choice: string;
  readonly reason: string;
  readonly wayBack: string;
  readonly publicInterface: boolean;
}

// A decision taken in the person's place, with the number of the question
// row it answers, when it answers one.
export type DecisionRow = Base & { readonly kind: 'decision' } & DecisionTerms & DecisionSource;

// A step the guard skipped, with the command that takes it later.
export interface SkipRow extends Base {
  readonly kind: 'skip';
  readonly guard: 'others' | 'money' | 'credentials';
  readonly command: string;
  readonly reason: string;
}

// A step the guard refused for want of a backup, with why.
export interface RefuseRow extends Base {
  readonly kind: 'refuse';
  readonly guard: 'no-backup';
  readonly cause: 'size' | 'critical-path' | 'not-literal' | 'extract-target';
  readonly command: string;
  readonly reason: string;
}

// A finish item held on the guard row whose number it names: a command item
// whose check the guard keeps from running, on a skip row or a size refusal
// whose command is that check (getHoldRefusal).
export interface HoldRow extends Base {
  readonly kind: 'hold';
  readonly item: string;
  readonly row: number;
}

// A copy the guard made before a delete or an overwrite.
export interface BackupRow extends Base {
  readonly kind: 'backup';
  readonly original: string;
  readonly copy: string;
  readonly bytes: number;
}

// The diff file of a review item, with its hash when the review was asked,
// and for a review of the finish list the whole text of the list it judges.
export interface JudgeRow extends Base {
  readonly kind: 'judge';
  readonly item: string;
  readonly diff: string;
  readonly hash: string;
  readonly list?: string;
}

// The reviewer that read an item's diff file.
export interface JudgeAgentRow extends Base {
  readonly kind: 'judge-agent';
  readonly item: string;
  readonly agentId: string;
}

// A reviewer's verdict on an item's diff of the hash it judged.
export interface VerdictRow extends Base {
  readonly kind: 'verdict';
  readonly item: string;
  readonly verdict: 'APPROVE' | 'REWORK';
  readonly hash: string;
  readonly agentId: string;
}

// A command naming an API key that the door let through as one of the run's
// --api-steps, as it was called.
export interface ApiStepRow extends Base {
  readonly kind: 'api-step';
  readonly command: string;
}

// What leaves an asked step to the person: a point of the agreement or a
// line of the plan. An ask that names none is the run's own finding.
export const askSources = ['agreement', 'plan'] as const;

// A question the run waits on for the person, with the finish items that
// cannot pass without the answer and why.
export interface AskRow extends Base {
  readonly kind: 'ask';
  readonly items: readonly string[];
  readonly question: string;
  readonly reason: string;
  readonly source?: (typeof askSources)[number];
}

// A line the person typed while an ask waited, which ends the wait of every
// ask row before it.
export interface ReplyRow extends Base {
  readonly kind: 'reply';
}

// What the Stop hook gave the main agent at a stop: the run's direction facts
// or the plan rows ready while nobody builds them, with the ids of the plan
// rows done and ready then, and the direction review it asked for, with its
// causes, when it asked for one. A direction check row names the number of
// the last record row its check read, 0 for none, which a row written by an
// older version lacks; the next check looks for verdicts and revisions after
// that row, so one written between the read and this row still counts.
export interface CheckRow extends Base {
  readonly kind: 'check';
  readonly scope: 'direction' | 'ready';
  readonly done: readonly string[];
  readonly ready: readonly string[];
  readonly review?: { readonly id: string; readonly causes: readonly string[] };
  readonly read?: number;
}

// The main agent's answer to the direction facts: where the run stands
// against the goals, its drift, what changes next and, after its first row,
// whether the change its last row promised happened.
export interface DirectionRow extends Base {
  readonly kind: 'direction';
  readonly stand: string;
  // Absent from a row an older version wrote.
  readonly spent?: string;
  readonly drift: string;
  readonly next: string;
  readonly previous?: string;
}

// A reading of the account's weekly limit at the run's start or end: its
// lines, or why none was read.
export type LimitRow = Base
  & { readonly kind: 'limit'; readonly phase: 'start' | 'end' }
  & ({ readonly lines: readonly string[] } | { readonly cause: string });

export type RunRow =
  | RevisionRow
  | QuestionRow
  | DecisionRow
  | SkipRow
  | RefuseRow
  | HoldRow
  | BackupRow
  | JudgeRow
  | JudgeAgentRow
  | VerdictRow
  | ApiStepRow
  | AskRow
  | ReplyRow
  | CheckRow
  | DirectionRow
  | LimitRow;
