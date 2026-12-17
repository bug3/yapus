const DEFECT = /^[1-9]\d* \S.{3,}$/;

export function verdict(text: string, paths: readonly string[]): 'APPROVE' | 'REWORK' | undefined {
  const [first, ...lines] = text.trim().split(/\r?\n/);

  if (first === 'APPROVE' && lines.length === 0) {
    return first;
  }

  // The defect text may cite other locations, so the path is read as a known prefix.
  if (first !== 'REWORK' || lines.length === 0 || !lines.every((line) => paths.some((path) =>
    line.startsWith(`${ path }:`) && DEFECT.test(line.slice(path.length + 1))))) {
    return undefined;
  }

  return 'REWORK';
}
