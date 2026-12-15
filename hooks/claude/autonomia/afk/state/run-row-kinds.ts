// The kinds of row a run's record.jsonl holds, each tagged in its kind field.
export const runRowKinds = [
  'revision',
  'question',
  'decision',
  'proposal',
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
] as const;

export type RunRowKind = (typeof runRowKinds)[number];

// What every row of a run's record.jsonl carries: its number in the record,
// from 1, and its ISO time.
interface Base {
  readonly n: number;
  readonly time: string;
}

// A change of finish.json, with the hash of the new file and why.
export interface RevisionRow extends Base {
  readonly kind: 'revision';
  readonly hash: string;
  readonly reason: string;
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

// Where a proposed rule goes: the project's memory rules, or the person's
// rules of every project.
export const proposalScopes = ['project', 'all'] as const;

// A rule proposed to the person, with its scope, why, and the numbers of the
// decision rows it comes from, when it names them.
export interface ProposalRow extends Base {
  readonly kind: 'proposal';
  readonly rule: string;
  readonly scope: (typeof proposalScopes)[number];
  readonly reason: string;
  readonly decisions?: readonly number[];
}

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

// The diff file of a review item, with its hash when the review was asked.
export interface JudgeRow extends Base {
  readonly kind: 'judge';
  readonly item: string;
  readonly diff: string;
  readonly hash: string;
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

export type RunRow =
  | RevisionRow
  | QuestionRow
  | DecisionRow
  | ProposalRow
  | SkipRow
  | RefuseRow
  | HoldRow
  | BackupRow
  | JudgeRow
  | JudgeAgentRow
  | VerdictRow
  | ApiStepRow
  | AskRow
  | ReplyRow;
