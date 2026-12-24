import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';
import { answerStop } from '../helpers/make-place.ts';
import { reviewRun } from '../helpers/review-run.ts';

test('allows a preparation that takes longer than ten seconds', (t) => {
  const { hook } = reviewRun(t);
  const bin = makeTempDir(t);

  writeFileSync(join(bin, 'git'), '#!/bin/sh\n'
    + 'if [ "$1" = --glob-pathspecs ]; then sleep 11; fi\n'
    + 'PATH="${PATH#*:}" exec git "$@"\n', { mode: 0o700 });
  const env = { ...hook.env, PATH: `${ bin }:${ hook.env.PATH ?? '' }` };
  const answer = answerStop({ ...hook, env });

  assert.match(String(answer?.reason), /finishItem.*F1/u);
});
