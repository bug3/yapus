import { writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { readRecord } from '../../../../shared/files/read-record.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import type { Job } from '../record/finish-job.ts';
import type { Result } from '../record/read-job.ts';
import schema from './answer-schema.json' with { type: 'json' };

const SUMMARY_LIMIT = 1500;
const DONE = 'DONE';
// A web job's verdict reaches the courier only as one word of letters.
const WEB_VERDICT = /^[a-z-]{1,20}$/iu;
const FNV_PRIME = 0x01000193;
const FNV_OFFSET_BASIS = 0x811c9dc5;

// Keep page text in the answer file. The courier holds Bash, so it sees
// only a verdict word and digests of text values for a web job. An answer in
// another form than the schema's, or a DONE with no text in it, gives
// undefined; the work of a write job is its edits, so its text may be blank.
export function getAnswer(job: Job, tokens: number): Result | undefined {
  const { directory, model, effort, access } = job;
  const raw = readAnswer(directory, access);

  if (raw === undefined) {
    return undefined;
  }

  const { status, summary, answer } = raw;
  const path = join(directory, 'answer.md');
  const endedAt = new Date();
  const seconds = Math.round((endedAt.getTime() - job.startedAt) / 1000);
  const isWeb = access === 'web';
  const word = getFirstLine(raw.verdict).trim();
  const verdict = word === '' || (isWeb && !WEB_VERDICT.test(raw.verdict)) ? 'none' : word;
  const text = [
    status,
    verdict,
    // A cut inside a character would print as another text than the stored
    // one, which the return gate compares.
    ...isWeb ? [] : [summary.slice(0, SUMMARY_LIMIT).toWellFormed()],
    `answer: ${ path } (${ String(answer.length) } characters)`,
    ...isWeb ? digestLine(answer) : [],
    `model: ${ model }, effort ${ effort }, access ${ access }, ${ String(seconds) } s, `
      + `${ String(tokens) } tokens`,
    `job: ${ basename(directory) }`,
  ].join('\n');

  writeFileSync(path, answer);

  return { kind: 'answered', status, verdict, text, endedAt: endedAt.toISOString() };
}

function readAnswer(
  directory: string,
  access: Job['access'],
): Readonly<Record<keyof typeof schema.properties, string>> | undefined {
  try {
    const raw = readRecord(join(directory, 'raw.json'));
    const { status, verdict, summary, answer } = raw;

    return typeof status === 'string' && schema.properties.status.enum.includes(status)
      && typeof verdict === 'string' && typeof summary === 'string' && typeof answer === 'string'
      && Object.keys(raw).length === schema.required.length
      && (status !== DONE || access === 'write' || answer.trim() !== '')
      ? { status, verdict, summary, answer }
      : undefined;
  } catch {
    return undefined;
  }
}

function digestLine(answer: string): string[] {
  const pending: unknown[] = [];
  const texts = new Set<string>();

  try {
    pending.push(JSON.parse(answer));
  } catch {
    return [];
  }

  // Walk in document order without recursing on deeply nested page content.
  while (pending.length > 0) {
    const value = pending.pop();

    if (typeof value === 'string') {
      texts.add(value.replace(/\s+/gu, ' ').trim());
    } else if (typeof value === 'object' && value !== null) {
      for (const item of Object.values(value).reverse()) {
        pending.push(item);
      }
    }
  }

  return [`digests: ${ [...texts].map(getDigest).join(' ') }`];
}

// Match deep-dive.js, including its use of UTF-16 units.
function getDigest(text: string): string {
  let hash = FNV_OFFSET_BASIS;

  for (let index = 0; index < text.length; index++) {
    hash = Math.imul(hash ^ text.charCodeAt(index), FNV_PRIME);
  }

  return (hash >>> 0).toString(16).padStart(8, '0');
}
