import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { readRecord } from '../../../../shared/files/read-record.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { isRecord } from '../../../../shared/is-record.ts';
import { readTranscriptLines } from '../../../shared/transcript/read-transcript-lines.ts';
import { blocked, type Job } from '../record/finish-job.ts';
import type { Result } from '../record/read-job.ts';
import schema from './answer-schema.json' with { type: 'json' };

const SUMMARY_LIMIT = 1500;
const FNV_PRIME = 0x01000193;
const FNV_OFFSET_BASIS = 0x811c9dc5;
const URL = /https?:\/\/[^\s"<>\\]+/gu;

export function readTokens(directory: string): number {
  const events = readTranscriptLines(readFileSync(join(directory, 'events.jsonl'), 'utf8'));
  const usage = events.findLast((event) => event.type === 'turn.completed')?.usage;

  return isRecord(usage) && typeof usage.input_tokens === 'number'
    && typeof usage.output_tokens === 'number' ? usage.input_tokens + usage.output_tokens : 0;
}

// Keep page text in the answer file. The courier holds Bash, so it sees
// only a verdict word and URL digests for a web job.
export function getAnswer(job: Job, tokens: number): Result {
  const { directory, model, effort, access } = job;
  const raw = readAnswer(directory);

  if (raw === undefined) {
    return blocked(directory, 'failed', 'Codex gave no answer in the required form');
  }

  const { status, summary, answer } = raw;
  const path = join(directory, 'answer.md');
  const endedAt = new Date();
  const seconds = Math.round((endedAt.getTime() - job.startedAt) / 1000);
  const isWeb = access === 'web';
  const word = getFirstLine(raw.verdict).trim();
  const verdict = word === '' || (isWeb && !/^[a-z-]{1,20}$/u.test(raw.verdict)) ? 'none' : word;
  const text = [
    status,
    verdict,
    ...isWeb ? [] : [summary.slice(0, SUMMARY_LIMIT)],
    `answer: ${ path } (${ String(answer.length) } characters)`,
    ...isWeb ? [`links: ${ getLinks(answer) }`] : [],
    `model: ${ model }, effort ${ effort }, access ${ access }, ${ String(seconds) } s, `
      + `${ String(tokens) } tokens`,
    `job: ${ basename(directory) }`,
  ].join('\n');

  writeFileSync(path, answer);

  return { kind: 'answered', status, verdict, text, endedAt: endedAt.toISOString() };
}

function readAnswer(directory: string): Readonly<Record<keyof typeof schema.properties, string>>
  | undefined {
  try {
    const raw = readRecord(join(directory, 'raw.json'));
    const { status, verdict, summary, answer } = raw;

    return typeof status === 'string' && schema.properties.status.enum.includes(status)
      && typeof verdict === 'string' && typeof summary === 'string' && typeof answer === 'string'
      && Object.keys(raw).length === schema.required.length
      ? { status, verdict, summary, answer }
      : undefined;
  } catch {
    return undefined;
  }
}

function getLinks(answer: string): string {
  return [...new Set(answer.match(URL))].map(getDigest).join(' ');
}

// Match deep-dive.js, including its use of UTF-16 units.
function getDigest(url: string): string {
  const hash = url.split('').reduce(
    (hashed, unit) => Math.imul(hashed ^ unit.charCodeAt(0), FNV_PRIME),
    FNV_OFFSET_BASIS,
  );

  return (hash >>> 0).toString(16).padStart(8, '0');
}
