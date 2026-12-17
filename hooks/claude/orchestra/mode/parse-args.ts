import { parseChange, type SettingChange } from '../../../shared/settings/parse-change.ts';
import { MODE, type Mode } from '../../../shared/settings/read-mode.ts';

export type ModeChange = SettingChange<Mode>;

// The arguments after the session id: exactly one of on or off, and --global
// at most once, in either order. Anything else is not a change.
export function parseArgs(args: readonly string[]): ModeChange | undefined {
  return parseChange(args, MODE.parse);
}
