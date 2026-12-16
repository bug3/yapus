import { runHook } from '../session/run-hook.ts';
import { checkCommand } from './check-command.ts';

await runHook(checkCommand);
