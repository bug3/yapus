import { getFirstLine } from '../../../shared/get-first-line.ts';
import { serve } from './serve.ts';

try {
  await serve(process.env);
} catch (error) {
  process.stderr.write(`Yapus Orchestra failed. ${ getFirstLine(error) }\n`);
  process.exitCode = 2;
}
