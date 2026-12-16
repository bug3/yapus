import type { Entry } from './read-entries.ts';

const PATH_PLACEHOLDER = '<path>';

const DESCRIPTION_PLACEHOLDER = '<description>';

const PLACEHOLDERS = new RegExp(`${ PATH_PLACEHOLDER }|${ DESCRIPTION_PLACEHOLDER }`, 'gu');

// What stands between two rules of one output.
const SEPARATOR = '\n\n';

export interface RuleFormat {
  readonly limit: number;
  // The line over a rule's body.
  readonly heading: string;
  // The line that stands for a rule whose body does not fit or was handed to
  // the session before.
  readonly pointer: string;
}

// The text of one output and the rules it holds whole, by their paths.
interface Handover {
  readonly text: string;
  readonly wholePaths: readonly string[];
}

// The rules in their order, with the most of the first not handed before
// whole that the limit allows, counting the lines of the rest.
export function formatRules(
  rules: readonly Entry[],
  texts: RuleFormat,
  handed: ReadonlySet<string>,
): Handover | undefined {
  const fresh = rules.map(({ path }) => path).filter((path) => !handed.has(path));
  // Every count of whole rules, the largest first.
  const wholeCounts = [...fresh.keys(), fresh.length].toReversed();

  return wholeCounts
    .map((count) => {
      const wholePaths = fresh.slice(0, count);
      const parts = rules.map((rule) => (wholePaths.includes(rule.path)
        ? `${ fill(texts.heading, rule) }\n${ rule.body.trim() }`
        : fill(texts.pointer, rule)));

      return { text: parts.join(SEPARATOR), wholePaths };
    })
    .find(({ text }) => text.length <= texts.limit);
}

// A function, since a replacement string would read a `$` of the path or the
// description as a pattern; one pass, so a placeholder written in either is
// left as it is.
function fill(line: string, rule: Entry): string {
  return line.replace(PLACEHOLDERS, (placeholder) => (
    placeholder === PATH_PLACEHOLDER ? rule.path : rule.description
  ));
}
