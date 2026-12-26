import type { Readable } from 'node:stream';

// JSON records end at LF. Node readline also splits U+2028 and U+2029, both valid
// inside a JSON string. The stream decoder keeps UTF-8 characters intact across chunks.
export function readLines(input: Readable, accept: (line: string) => void): void {
  const pieces: string[] = [];

  input.setEncoding('utf8');
  input.on('data', (chunk: string) => {
    let begin = 0;
    let end = chunk.indexOf('\n');

    while (end !== -1) {
      pieces.push(chunk.slice(begin, end));
      accept(pieces.join(''));
      pieces.length = 0;
      begin = end + 1;
      end = chunk.indexOf('\n', begin);
    }

    if (begin < chunk.length) {
      pieces.push(chunk.slice(begin));
    }
  });
  input.once('end', () => {
    if (pieces.length > 0) {
      accept(pieces.join(''));
    }
  });
}
