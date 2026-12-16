const LANGUAGES = [
  [/\btypescript\b/i, 'file.ts'],
  [/\b(?:go|golang)\b/i, 'file.go'],
  [/\bpython\b/i, 'file.py'],
  [/\b(?:bash|shell)\b/i, 'file.sh'],
  [/\bmarkdown\b/i, 'file.md'],
] as const;

export function promptPaths(prompt: string): string[] {
  const paths = [...prompt.matchAll(/[\p{L}\d_./-]+\.[a-zA-Z0-9]+(?:[/.][\w.-]+)*/gu)]
    .map(([path]) => path.replace(/[.]+$/, ''));
  const hints = LANGUAGES.flatMap(([pattern, path]) => pattern.test(prompt) ? [path] : []);

  return [...new Set([...paths, ...hints])].slice(0, 100);
}
