export function verdict(text: string, paths: readonly string[]): 'APPROVE' | 'REWORK' | undefined {
  const [first, ...lines] = text.trim().split(/\r?\n/);

  if (first === 'APPROVE' && lines.length === 0) {
    return first;
  }

  if (first !== 'REWORK' || lines.length === 0 || !lines.every((line) => {
    const match = /^(.+):[1-9]\d* \S.{3,}$/.exec(line);

    return match !== null && paths.includes(match[1] ?? '');
  })) {
    return undefined;
  }

  return 'REWORK';
}
