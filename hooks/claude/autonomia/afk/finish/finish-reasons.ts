// The lines the finish check gives the model: why it refuses finish.json, why
// a command it did not run fails, and how each item stands. record revise
// gives the lines on a list's items, limits and criteria too.
export const finishReasons = {
  noRevision: 'finish.json has no revision row; record it with record revise --reason <why>',
  changed: (row: number): string => 'finish.json changed after its last revision row '
    + `${ String(row) }; record the change with record revise --reason <why>`,
  noItem: 'finish.json has no item; add the items that say when the work is done',
  badId: (id: string): string => `${ id } is not an item id of the form F<n> used once; `
    + 'give each item its own id, F1 to Fn',
  limit: (id: string, seconds: number): string => `${ id } has limitSeconds ${ String(seconds) }; `
    + 'give a command item 1 to 1800 seconds',
  total: (seconds: number): string => 'the limitSeconds of the command items add up to '
    + `${ String(seconds) }; keep the sum at most 1800 seconds`,
  missingCriterion: (criterion: string, plan: string): string => 'finish.json leaves out '
    + `criterion ${ criterion } of the plan ${ plan }; add an item for it, or remove it with `
    + `record revise --reason <why> naming ${ criterion }`,
  goalsChanged: (row: number): string => 'finish.json changes the goals of revision 0 (row '
    + `${ String(row) }); put them back as revision 0 has them, since the goals stay as the `
    + 'handover gave them',
  skipped: (id: string): string => 'the guard skips this command, so the finish check does not '
    + 'run it; run it once as a Bash call, which the guard records as a skip row, then hold '
    + `${ id } with record hold ${ id } <row>`,
  skippedRow: (id: string, row: number): string => `row ${ String(row) } records this command `
    + 'as a step the guard skipped, so the finish check does not run it; hold '
    + `${ id } with record hold ${ id } ${ String(row) }`,
  backup: (path: string, more: number): string => `this command removes or overwrites ${ path }`
    + `${ more === 0 ? '' : ` and ${ String(more) } more` }, which the restore point does not `
    + 'hold; write a finish command that leaves them alone',
  // The path stands in it, since a verdict goes to the diff whose path the
  // reviewer's last such message holds; an item's id names none.
  noVerdict: ({ id, row, agentId, diff }: {
    readonly id: string;
    readonly row: number;
    readonly agentId: string;
    readonly diff: string;
  }): string => `row ${ String(row) } `
    + `records that reviewer ${ agentId } read this diff, and no verdict of it follows; a `
    + 'reviewer still running, one whose return held no readable verdict line and one whose task '
    + `names several diffs look alike here; once it has returned, name the diff file ${ diff } `
    + 'alone to it and ask for its verdict line plain, APPROVE or REWORK first on the line after '
    + `its status word, or judge ${ id } again with record judge ${ id }`,
  item: {
    pass: (id: string): string => `${ id } pass`,
    held: (id: string): string => `${ id } held`,
    asked: (id: string): string => `${ id } asked`,
    exit: (id: string, code: number): string => `${ id } fail, exit ${ String(code) }`,
    signal: (id: string): string => `${ id } fail, ended by a signal`,
    timeout: (id: string, seconds: number): string => `${ id } timeout, killed after `
      + `${ String(seconds) } s`,
    guarded: (id: string, reason: string): string => `${ id } guarded, not run: ${ reason }`,
    rework: (id: string): string => `${ id } fail: the review of its text and diff as they are `
      + `now asks for rework; repair what it names, then judge it again with record judge ${ id }`,
    timeLeft: (id: string, usedAt: string): string => `${ id } fail: the run has time left for `
      + `its goal, and the item passes from ${ usedAt } on; go on with that goal until then`,
    unjudged: (id: string): string => `${ id } unjudged: no review of its text and diff as they `
      + `are now; judge it with record judge ${ id }`,
  },
  summary: (done: number, all: number): string => `${ String(done) } of ${ String(all) } `
    + 'items pass or are held',
};
