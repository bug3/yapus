import { context, runHook } from '../session/run-hook.ts';

await runHook(({ event }) => event === 'SessionStart'
  ? context(event, 'For deep work, settle scope and human decisions with contextus:discussion. '
    + 'Use contextus:deep-dive for repository evidence; it does not research the web.')
  : undefined);
