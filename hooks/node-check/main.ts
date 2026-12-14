import { closeSync, writeSync } from 'node:fs';
import { getNodeFailure } from './get-node-failure.ts';

// hooks/run.sh preloads this file into the node that runs a hook, so the
// version is checked in that process before the hook loads. run.sh opens
// STARTED_FD and takes a node that never writes to it for one that could not
// start; it is closed at once, so the hook and its children never hold it.
const STARTED_FD = 3;
const PREFIX = 'yapus run.sh';
const FAILURE_EXIT = 2;

markStarted();
refuseUnsupportedNode(process.versions.node);

function markStarted(): void {
  writeSync(STARTED_FD, 'started');
  closeSync(STARTED_FD);
}

// writeSync, because process.exit can drop a pending write to a pipe.
function refuseUnsupportedNode(version: string): void {
  const failure = getNodeFailure(version);

  if (failure !== undefined) {
    writeSync(process.stderr.fd, `${ PREFIX }: ${ failure }\n`);
    process.exit(FAILURE_EXIT);
  }
}
