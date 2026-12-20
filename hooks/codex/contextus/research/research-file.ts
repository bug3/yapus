import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { getPlansDirectory } from '../../../shared/plan-link/get-plans-directory.ts';
import { validPlan } from '../valid-plan.ts';
import type { Outcome } from './judge.ts';

export interface Finding {
  readonly lane?: 'web';
  readonly question: string;
  readonly questionId?: string;
  readonly claim: string;
  readonly source: string;
  readonly outcome: Outcome;
  readonly evidence: string;
}

export interface Research {
  readonly findings: readonly Finding[];
  readonly web: 'used' | 'requested' | 'not used';
}

const SECTIONS = [
  ['verified', 'Supported'], ['not supported', 'Not supported'], ['undecided', 'Unverified'],
] as const;

const ENTITIES = new Map([['&', '&amp;'], ['<', '&lt;'], ['>', '&gt;']]);
const MAX_LINE = 1200;
// The folder of a plan's research files, each named by its digest.
const RESEARCH_FOLDER = 'research';

// Sources and model output are untrusted. Escape once, preserving operators
// and code punctuation when Markdown is rendered. A `-`, `=`, `+`, `.`, `)`,
// `:` or `@` is escaped only where it makes structure: the marks of a line that
// is a setext underline, the first mark of a thematic break or of a list item,
// and the marks GFM reads as a bare web or mail address, so no quoted line can
// turn into a heading, a list or a link while plain text such as `src/a.ts:2`
// or `--force` stays as it is.
function literal(text: string): string {
  const line = text.replaceAll(/[\r\n]/g, ' ').trim();
  const shown = line.length > MAX_LINE ? `${ line.slice(0, MAX_LINE) } [cut]` : line;

  return shown.replaceAll(/[&<>\x60|\\[\]!*#_~]|(?<=^=*)=(?==*$)|(?<=^-*)-(?=-*$)|^-(?=[-\s]*$)|^[-+](?=\s|$)|(?<=^\d+)[.)](?=\s|$)|:(?=\/\/)|(?<=www)\.|(?<=[\w.+-])@(?=[\w-])/giu, (symbol) =>
    ENTITIES.get(symbol) ?? `&#${ String(symbol.charCodeAt(0)) };`);
}

export function researchFile(
  project: string,
  plan: string,
  { findings, web }: Research,
): string {
  if (!validPlan(plan) || findings.length === 0) {
    throw new Error('Use a valid plan and at least one checked finding');
  }

  const directory = join(getPlansDirectory(project), plan);

  if (realpathSync(directory) !== directory) {
    throw new Error('Refusing a linked research destination');
  }

  const content = [
    '# Research', '', 'Source support describes the cited evidence. Verify critical facts.',
    '', `Web research was ${ web }.`, '',
    ...SECTIONS.flatMap(([outcome, heading]) => [
      `## ${ heading }`, '',
      ...findings.filter((entry) => entry.outcome === outcome).flatMap((entry) => [
        `- ${ literal(entry.claim) } (${ literal(entry.source) })`,
        ...entry.evidence.split(/\r?\n/).map((line) => `  > ${ literal(line) }`), '',
      ]),
    ]),
  ].join('\n');
  const folder = join(directory, RESEARCH_FOLDER);

  mkdirSync(folder, { recursive: true });

  if (realpathSync(folder) !== folder) {
    throw new Error('Refusing a linked research destination');
  }

  const path = join(folder, `${ digest(content) }.md`);

  if (existsSync(path)) {
    if (realpathSync(path) === path && readFileSync(path, 'utf8') === content) {
      return path;
    }

    throw new Error('Research destination already contains different content');
  }

  writeFileSync(path, content, { flag: 'wx', mode: 0o600 });

  return path;
}

function digest(text: string): string {
  const hash = text.split('').reduce((state, character) =>
    Math.imul(state ^ character.charCodeAt(0), 16777619), 2166136261);

  return (hash >>> 0).toString(16).padStart(8, '0');
}
