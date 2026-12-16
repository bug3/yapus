import { runHook } from '../session/run-hook.ts';
import { applyRules } from './apply-rules.ts';

await runHook(applyRules);
