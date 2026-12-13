// The ref under which the run's restore point lives: refs/yapus/afk/<runId>.
// The point's own refs sit under it, and a later state of the same run under
// a name of its own below it.
export function getRestorePointRef(runId: string): string {
  return `refs/yapus/afk/${ runId }`;
}
