// The ids a review of the run is judged by, each the name of its diff file
// under the run's judge/: a review item of finish.json, F1 to Fn, a review
// of the finish list, R0 for the start check and R1 to Rn for the revisions
// after it, and a review of the run's direction, D1 to Dn, which the Stop
// hook asks for.
export const judgeIds = {
  item: /^F[1-9]\d*$/u,
  list: /^R(0|[1-9]\d*)$/u,
  direction: /^D[1-9]\d*$/u,
} as const;

// Whether the text is a judge id of any kind.
export function isJudgeId(text: string): boolean {
  return Object.values(judgeIds).some((pattern) => pattern.test(text));
}

// The revision a review of the finish list judges, 0 for the start check, or
// undefined when the id names no such review.
export function getListRevision(id: string): number | undefined {
  const match = judgeIds.list.exec(id);

  return match === null ? undefined : Number(match[1]);
}
