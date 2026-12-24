import type { Fields } from '../../../shared/files/read-record.ts';

// Codex starts its stdio server without these variables of the session, and a plugin's mcp.json
// can neither list nor expand them (measured on codex-cli 0.180.0). The hook that registers a
// Claude task keeps them for it, so the task meets the login and the network the person's own
// CLI does.
const NAMES = [
  'CLAUDE_CONFIG_DIR', 'HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NO_PROXY',
  'no_proxy', 'NODE_EXTRA_CA_CERTS',
] as const;
// The registration is a file, so a proxy address that carries a login stays out of it.
const LOGIN = '@';

export type SessionEnv = Readonly<Partial<Record<typeof NAMES[number], string>>>;

export function sessionEnv(source: Fields): SessionEnv {
  return Object.fromEntries(NAMES.flatMap((name) => {
    const setting = source[name];

    return typeof setting !== 'string' || (/proxy/iu.test(name) && setting.includes(LOGIN))
      ? [] : [[name, setting]];
  }));
}
