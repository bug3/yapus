export interface SettingChange<T> {
  readonly choice: T;
  readonly isGlobal: boolean;
}

// The arguments after the session id: exactly one choice parse accepts, and
// --global at most once, in either order. Anything else is not a change.
export function parseChange<T>(
  args: readonly string[],
  parse: (arg: string) => T | undefined,
): SettingChange<T> | undefined {
  const choices = args.map((arg) => parse(arg)).filter((parsed) => parsed !== undefined);
  const globals = args.filter((arg) => arg === '--global');
  const [choice] = choices;

  if (choice === undefined || choices.length > 1 || globals.length > 1
    || choices.length + globals.length < args.length) {
    return undefined;
  }

  return { choice, isGlobal: globals.length === 1 };
}
