import { appendFileSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const event: unknown = JSON.parse(readFileSync(0, 'utf8'));

if (event !== null && typeof event === 'object' && 'file_path' in event
  && typeof event.file_path === 'string') {
  appendFileSync(join(process.env.HOME ?? '', 'loaded'), `${ basename(event.file_path) }\n`);
}
