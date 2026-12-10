import { ESLint } from 'eslint';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { after, test } from 'node:test';

const ROOT = join(import.meta.dirname, '..', '..', '..', '..', '..', '..');
const CONFIG = join(ROOT, 'hooks', 'ordo', 'repo', 'files', 'typescript', 'eslint.config.ts');
const BACKUP_DIR = join('.yapus', 'backups');
const SAMPLE = 'sample.ts';
// Breaks @stylistic/semi and nothing else.
const SAMPLE_TEXT = 'export const COUNT = 1\n';
const TSCONFIG_TEXT = '{ "compilerOptions": { "strict": true } }\n';

// One lint run over the same file outside and under .yapus serves every test
// in the file; the files stay out of the repository.
const REPO = mkdtempSync(join(tmpdir(), 'yapus-eslint-'));

mkdirSync(join(REPO, BACKUP_DIR), { recursive: true });
writeFileSync(join(REPO, 'tsconfig.json'), TSCONFIG_TEXT);
writeFileSync(join(REPO, SAMPLE), SAMPLE_TEXT);
writeFileSync(join(REPO, BACKUP_DIR, SAMPLE), SAMPLE_TEXT);

const reports = await new ESLint({
  cwd: REPO,
  flags: ['unstable_native_nodejs_ts_config'],
  overrideConfigFile: CONFIG,
}).lintFiles(['.']);

after(() => {
  rmSync(REPO, { recursive: true, force: true });
});

function getRuleIds(path: string): readonly (string | null)[] | undefined {
  return reports
    .find((report) => relative(REPO, report.filePath) === path)
    ?.messages.map((message) => message.ruleId);
}

test('reports a rule break in a file outside .yapus', () => {
  assert.deepEqual(getRuleIds(SAMPLE), ['@stylistic/semi']);
});

test('lints no file under .yapus', () => {
  assert.equal(getRuleIds(join(BACKUP_DIR, SAMPLE)), undefined);
});
