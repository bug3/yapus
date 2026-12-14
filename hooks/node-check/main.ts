import { closeSync, writeSync } from 'node:fs';

// hooks/run.sh preloads this file into the node that runs a hook, so the
// version is checked in that process before the hook loads. run.sh opens
// STARTED_FD and takes a node that never writes to it for one that could not
// start; it is closed at once, so the hook and its children never hold it.
// The check stays in this one file with no relative import, so run.sh's
// check that this file is readable covers everything that runs before the
// write.
const STARTED_FD = 3;
const PREFIX = 'yapus run.sh';
const FAILURE_EXIT = 2;
// The oldest major version of Node the hooks run on; hooks/run.sh names it
// in its own install line too.
const MINIMUM_MAJOR = 24;
const INSTALL_NODE = `install Node ${ String(MINIMUM_MAJOR) } or newer`;
const DIGITS = /^[0-9]+$/u;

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

// Why Node of the version process.versions.node gives cannot run the hooks,
// in run.sh's words, or undefined when it can.
function getNodeFailure(version: string): string | undefined {
  const [major = ''] = version.split('.');

  if (!DIGITS.test(major)) {
    return `node reported version '${ major }'; ${ INSTALL_NODE }`;
  }

  return Number(major) < MINIMUM_MAJOR ? `node ${ major } found; ${ INSTALL_NODE }` : undefined;
}
