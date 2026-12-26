import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { openServer } from '../../../hooks/codex/transport/open-server.ts';
import { readLines } from '../../../hooks/codex/transport/read-lines.ts';
import { makeLab } from '../fixtures/make-lab.ts';

test('a byte at a time and adjacent replies use only LF as the record delimiter', async () => {
  const text = JSON.stringify({ text: 'ö\u2028x\u2029🙂' });
  const input = Readable.from([...Buffer.from(`${ text }\n${ text }\n{}`)]
    .map((byte) => Buffer.of(byte)));
  const delivered: string[] = [];

  readLines(input, (line) => delivered.push(line));
  await new Promise<void>((resolve) => {
    input.once('end', resolve);
  });
  assert.deepEqual(delivered, [text, text, '{}']);
});

test('the client keeps Unicode separators in a fragmented reply', async (t) => {
  const lab = makeLab(t);
  const cli = join(lab.root, 'codex');
  const text = 'ö\u2028x\u2029🙂';

  writeFileSync(cli, `#!${ process.execPath }
const input = require('node:readline').createInterface({ input: process.stdin });
input.on('line', (line) => {
  const {id} = JSON.parse(line);
  if (id === undefined) return;
  const message = JSON.stringify({id, result: {text: ${ JSON.stringify(text) }}}) + '\\r\\n';
  for (const byte of Buffer.from(message)) process.stdout.write(Buffer.of(byte));
});
`, { mode: 0o700 });

  const server = await openServer({ ...lab, cli });

  try {
    assert.deepEqual(await server.call('echo', {}), { text });
  } finally {
    server.close();
    await server.stopped;
  }
});
