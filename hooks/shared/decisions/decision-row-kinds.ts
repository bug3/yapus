// The kinds of row the person's decision record holds, each tagged in its
// kind field.
export const decisionRowKinds = [
  'box',
  'typed',
  'correction',
  'confirmation',
  'model',
  'agreement',
  'lesson',
] as const;

export type DecisionRowKind = (typeof decisionRowKinds)[number];

// How the person answered a box: took the recommended option, picked another
// while one was recommended, picked with none recommended, or wrote own text.
// A multi-select answer took the recommendation when its labels equal the
// recommended ones.
export const BOX_FORMS = [
  'took-recommended',
  'other-option',
  'no-recommendation',
  'own-text',
] as const;

export type BoxForm = (typeof BOX_FORMS)[number];

// Where a lesson went: nowhere, a check, the repository's text, a work item,
// the project's memory or the person's rules.
export const lessonHomes = [
  'nothing',
  'check',
  'repository',
  'work',
  'project',
  'person',
] as const;

export type LessonHome = (typeof lessonHomes)[number];

// What every row carries: its id, <YYYY-MM>:<n>, which names its month file
// and its number in it; that number, from 1; its ISO time; the absolute path
// of the project the session opened in; the session id; and where a row not
// written by a session came from, such as census:<id>.
interface Base {
  readonly id: string;
  readonly n: number;
  readonly time: string;
  readonly project: string;
  readonly session: string;
  readonly origin?: string;
}

export interface BoxOption {
  readonly label: string;
  readonly description: string;
}

// A question of a box the person answered, with the labels recommended and
// the answer: a label, the labels of a multi-select or the person's text.
export interface BoxRow extends Base {
  readonly kind: 'box';
  readonly question: string;
  readonly header: string;
  readonly options: readonly BoxOption[];
  readonly multiSelect: boolean;
  readonly recommended: readonly string[];
  readonly answer: string | readonly string[];
  readonly notes?: string;
  readonly form: BoxForm;
}

// A decision the person gave in typed text, with the part of the typed line
// quoted and that line's time.
export interface TypedRow extends Base {
  readonly kind: 'typed';
  readonly question: string;
  readonly choice: string;
  readonly quote: string;
  readonly quoteTime: string;
}

// A correction the person gave, with the id of the row it stands in place
// of, when it names one.
export interface CorrectionRow extends Base {
  readonly kind: 'correction';
  readonly choice: string;
  readonly quote: string;
  readonly quoteTime: string;
  readonly question?: string;
  readonly corrects?: string;
}

// The person's ok on a model row, named by its id.
export interface ConfirmationRow extends Base {
  readonly kind: 'confirmation';
  readonly confirms: string;
  readonly quote: string;
  readonly quoteTime: string;
}

// A decision the model took in an afk run, unconfirmed: the run's id, the
// number of its decision row in the run's record.jsonl, where the decision
// came from, and the text of the question row it answers, when it answers
// one.
export interface ModelRow extends Base {
  readonly kind: 'model';
  readonly run: string;
  readonly runRow: number;
  readonly subject: string;
  readonly choice: string;
  readonly reason: string;
  readonly source: string;
  readonly question?: string;
}

// The person's ok to one text of an agreement, its choice naming that text,
// with the part of the typed line quoted and that line's time, or the answer
// and the time of the box row it was picked in. It approves that text alone,
// so it asks for no rule and is no precedent.
export interface AgreementRow extends Base {
  readonly kind: 'agreement';
  readonly choice: string;
  readonly quote: string;
  readonly quoteTime: string;
}

// The disposition of the lesson a row taught, named by that row's id: the
// home it went to, the path written there, which a lesson of no home lacks,
// and why.
export interface LessonRow extends Base {
  readonly kind: 'lesson';
  readonly lessonOf: string;
  readonly home: LessonHome;
  readonly path?: string;
  readonly reason: string;
}

export type DecisionRecordRow =
  | BoxRow
  | TypedRow
  | CorrectionRow
  | ConfirmationRow
  | ModelRow
  | AgreementRow
  | LessonRow;

// A row of each kind before it is numbered and timed.
type Unnumbered<Row> = Row extends DecisionRecordRow ? Omit<Row, 'id' | 'n' | 'time'> : never;

export type NewDecisionRecordRow = Unnumbered<DecisionRecordRow>;
