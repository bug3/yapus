// The directory the plugins share their settings and records in, taken from
// a plugin's data directory: resolved with its path, unconfigured when there
// is none to take, or invalid with why it cannot be taken.
export type StateDirectory =
  | { readonly kind: 'resolved'; readonly path: string }
  | { readonly kind: 'unconfigured' }
  | { readonly kind: 'invalid'; readonly detail: string };

// The state directory of a plugin's data directory, CLAUDE_PLUGIN_DATA: the
// data directory itself, or unconfigured when it is unset or empty. The
// environment, which holds the configuration directory, is not read yet;
// every caller passes it already.
export function resolveStateDirectory(
  pluginDataDir: string | undefined,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- kept for its callers.
  env: NodeJS.ProcessEnv,
): StateDirectory {
  return pluginDataDir === undefined || pluginDataDir === ''
    ? { kind: 'unconfigured' }
    : { kind: 'resolved', path: pluginDataDir };
}
