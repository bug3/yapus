import type {
  BoxRow,
  DecisionRecordRow,
} from '../../../../shared/decisions/decision-row-kinds.ts';

const ASK_AGAIN = 'ask for the ok in a question box of its own, with the ok as its one '
  + 'recommended option, its label ending in (Recommended), or record an ok the person typed '
  + 'with --quote';

// The time of the box answer that is the person's ok, or why none is.
export type BoxOk =
  | { readonly kind: 'ok'; readonly time: string }
  | { readonly kind: 'failure'; readonly detail: string };

// Finds the person's ok in the last question box the session answered in
// Claude Code. Only the one recommended option of a single-select box is an
// ok, so another option and the person's own text are none; a closed box
// leaves no row, so the box before it is read and its answer has to match
// the label given. One answer gives one ok: a text changed after it needs a
// new box. The rows come in the order they were written. Pure.
export function findBoxOk(
  rows: readonly DecisionRecordRow[],
  sessionId: string,
  answer: string,
): BoxOk {
  const box = rows.findLast((row): row is BoxRow => row.kind === 'box'
    && row.origin !== 'codex' && row.session === sessionId);

  if (box === undefined) {
    return refuse('the decision record holds no question box answer of this session');
  }

  if (box.answer !== answer) {
    const given = typeof box.answer === 'string' ? box.answer : box.answer.join(', ');

    return refuse(`the session's last question box, row ${ box.id }, was answered "${ given }", `
      + `not "${ answer }"`);
  }

  if (box.recommended.length !== 1 || box.recommended[0] !== answer) {
    return refuse(`the answer of row ${ box.id } is not the one recommended option of its box`);
  }

  const used = rows.find((row) => row.kind === 'agreement' && row.origin !== 'codex'
    && row.session === sessionId && row.quoteTime === box.time);

  return used === undefined
    ? { kind: 'ok', time: box.time }
    : refuse(`the answer of row ${ box.id } already gave the ok of row ${ used.id }`);
}

function refuse(cause: string): BoxOk {
  return { kind: 'failure', detail: `${ cause }; ${ ASK_AGAIN }` };
}
