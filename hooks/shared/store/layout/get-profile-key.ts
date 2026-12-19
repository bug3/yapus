import { createHash } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';

// The profile level of a harness's state: `default` for the harness's
// default home, else the sha256 of the home's real path, so that two homes
// of one harness keep their state apart.
export function getProfileKey(harnessHome: string, defaultHome: string): string {
  const home = toRealPath(harnessHome);

  return home === toRealPath(defaultHome)
    ? 'default'
    : createHash('sha256').update(home).digest('hex');
}

function toRealPath(path: string): string {
  return existsSync(path) ? realpathSync(path) : path;
}
