import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { getTarget } from '../../../../shared/settings/get-target.ts';
import { resolveStateDirectory } from '../../../../shared/state/resolve-state-directory.ts';
import { getHybridLines, PLACES } from '../../../shared/hybrid/get-hybrid-lines.ts';

const PROGRAM = 'orchestra hybrid lines';
const USAGE = `usage: ${ PROGRAM } <dataDir> <sessionId> ${ PLACES.join('|') }`;

function main(): void {
  const [pluginDataDir, sessionId, name, ...extra] = process.argv.slice(2);
  const state = resolveStateDirectory(pluginDataDir, process.env);
  const target = getTarget(state.kind === 'resolved' ? state.path : undefined, sessionId);
  const place = PLACES.find((word) => word === name);

  if (target === undefined || place === undefined || extra.length > 0) {
    fail(state.kind === 'invalid' ? state.detail : USAGE);

    return;
  }

  const text = getHybridLines(target, place);

  if (text !== '') {
    process.stdout.write(`${ text }\n`);
  }
}

// A skill whose shell line fails does not load at all, so a failure here
// costs the mode's lines and leaves the exit code at 0.
function fail(detail: string): void {
  process.stderr.write(`${ formatMessage(PROGRAM, detail) }\n`);
}

try {
  main();
} catch (error) {
  fail(`crashed: ${ getFirstLine(error) }; tell the person`);
}
