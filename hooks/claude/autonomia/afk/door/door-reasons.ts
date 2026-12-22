// The steps of the run text's decision order in short, for the door's and
// the stop's reasons; their long form is the Decisions section of
// command/run.md.
export const DECISION_ORDER_STEPS = 'a step the guard skips or refuses, which you leave to the '
  + 'guard unless it names a retry, a step the agreement or the plan leaves to the person, an '
  + 'item that needs the person\'s own act or a finish line out of reach after repair, each of '
  + 'these three asked on its finish items with `record ask` or, with none, recorded as left to '
  + 'the person, the agreement, the plan or the project, a precedent `record search` finds, your '
  + 'own recommendation';

// The run text's decision order in one clause, for a refused question.
const ORDER = `take the first step of the run text's decision order that answers it: ${
  DECISION_ORDER_STEPS }`;

// The reasons the door gives the run's model for a call it refuses, and the
// row number it adds to the guard's reason for a skip or a refusal an item
// can be held on.
export const doorReasons = {
  question: (decide: string): string => `nobody is here to answer; ${ ORDER }; record a decision `
    + `you take with \`${ decide }\` and that step's \`--source\`, and continue`,
  questions: (decide: string, rows: readonly number[]): string => 'nobody is here to answer; '
    + `on each question, ${ ORDER }; record each decision you take with \`${ decide }\` `
    + `and that step's \`--source\`, <n> being ${ joinRows(rows) } in the order of the questions, `
    + 'and continue',
  decide: (record: string, question: string): string => `${ record } decide --question `
    + `${ question } --subject <text> --choice <text> --reason <text> --way-back <text>`,
  enterPlanMode: 'a run does not enter plan mode; plan in a file and go on',
  exitPlanMode: 'the person switched this session to plan mode; write the plan to a file and '
    + 'end your turn',
  deadline: 'the run\'s time limit has passed; end your turn, and the run ends with its report',
  stateNotFound: (marker: string, why: string): string => 'an /afk run is active on this '
    + `machine (${ marker }), and the afk door cannot find the state directory of its runs: ${
      why }; no guard can judge this call, so it is refused until the person fixes that`,
  row: (reason: string, row: number): string => `${ reason }; recorded as row ${
    String(row) }`,
};

function joinRows(rows: readonly number[]): string {
  const words = rows.map(String);

  return words.length < 2
    ? words.join('')
    : `${ words.slice(0, -1).join(', ') } and ${ words.at(-1) ?? '' }`;
}
