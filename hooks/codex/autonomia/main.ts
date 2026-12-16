import { runHook } from '../session/run-hook.ts';
import { checkRequest } from './check-request.ts';

await runHook(checkRequest);
