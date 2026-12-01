export interface SettingChange<T> {
  readonly value: T;
  readonly isGlobal: boolean;
}

// The arguments after the session id: exactly one value parse accepts, and
// --global at most once, in either order. Anything else is not a change.
export function parseChange<T>(
  args: readonly string[],
  parse: (arg: string) => T | undefined,
): SettingChange<T> | undefined {
  const values = args.map((arg) => parse(arg)).filter((parsed) => parsed !== undefined);
  const globals = args.filter((arg) => arg === '--global');
  const [value] = values;

  if (value === undefined || values.length > 1 || globals.length > 1
    || values.length + globals.length < args.length) {
    return undefined;
  }

  return { value, isGlobal: globals.length === 1 };
}
