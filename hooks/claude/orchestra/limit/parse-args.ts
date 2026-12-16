import { parseChange, type SettingChange } from '../../../shared/settings/parse-change.ts';
import { LIMIT } from '../../../shared/settings/read-limit.ts';

export type LimitChange = SettingChange<number>;

// The arguments after the session id: exactly one whole number, and --global
// at most once, in either order. Anything else is not a change.
export function parseArgs(args: readonly string[]): LimitChange | undefined {
  return parseChange(args, parseSafeLimit);
}

// A number past the safe range is refused: it would be written as 1e+21,
// which no gate reads, or rounded (9007199254740993 to ...992) before it is written.
function parseSafeLimit(arg: string): number | undefined {
  const limit = LIMIT.parse(arg);

  return limit !== undefined && Number.isSafeInteger(limit) ? limit : undefined;
}
