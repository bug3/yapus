// The oldest major version of Node the hooks run on; hooks/run.sh names it
// in its own install line too.
const MINIMUM_MAJOR = 24;
const INSTALL_NODE = `install Node ${ String(MINIMUM_MAJOR) } or newer`;
const DIGITS = /^[0-9]+$/u;

// Why Node of the version process.versions.node gives cannot run the hooks,
// in run.sh's words, or undefined when it can.
export function getNodeFailure(version: string): string | undefined {
  const [major = ''] = version.split('.');

  if (!DIGITS.test(major)) {
    return `node reported version '${ major }'; ${ INSTALL_NODE }`;
  }

  return Number(major) < MINIMUM_MAJOR ? `node ${ major } found; ${ INSTALL_NODE }` : undefined;
}
