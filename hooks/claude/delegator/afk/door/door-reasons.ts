// The reasons the door gives the run's model for a call it refuses, and the
// row number it adds to the guard's reason for a skip or a refusal an item
// can be held on.
export const doorReasons = {
  question: (decide: string): string => 'nobody is here to answer; take your own '
    + `recommendation, record it with \`${ decide }\` and continue`,
  questions: (decide: string, rows: readonly number[]): string => 'nobody is here to answer; '
    + `take your own recommendation on each question, record each with \`${ decide }\`, <n> `
    + `being ${ joinRows(rows) } in the order of the questions, and continue`,
  decide: (record: string, question: string): string => `${ record } decide --question `
    + `${ question } --subject <text> --choice <text> --reason <text> --way-back <text>`,
  enterPlanMode: 'a run does not enter plan mode; plan in a file and go on',
  exitPlanMode: 'the person switched this session to plan mode; write the plan to a file and '
    + 'end your turn',
  deadline: 'the run\'s time limit has passed; end your turn, and the run ends with its report',
  row: (reason: string, row: number): string => `${ reason }; recorded as row ${
    String(row) }`,
};

function joinRows(rows: readonly number[]): string {
  const words = rows.map(String);

  return words.length < 2
    ? words.join('')
    : `${ words.slice(0, -1).join(', ') } and ${ words.at(-1) ?? '' }`;
}
