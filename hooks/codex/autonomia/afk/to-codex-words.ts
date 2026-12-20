// Claude Code's command word standing alone: not a segment of a path, such
// as .yapus/afk/ or refs/yapus/afk/<run>, nor the head of a longer name, such
// as /afk-active.
const CLAUDE_COMMAND = /(?<![\w./~-])\/afk(?![\w/-])/gu;
const CODEX_COMMAND = '$autonomia:afk';

// A Claude Code afk program's text as a person or the model reads it on
// Codex, where the word a person types is $autonomia:afk, not /afk.
export function toCodexWords(text: string): string {
  return text.replace(CLAUDE_COMMAND, () => CODEX_COMMAND);
}
