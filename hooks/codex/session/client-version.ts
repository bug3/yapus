const TESTED = ['0.178.0', '0.178.0-alpha.5'] as const;

export function clientVersion(output: string): string {
  const release = TESTED.find((version) => output.trim() === `codex-cli ${ version }`);

  if (release === undefined) {
    throw new Error('Unverified Codex CLI. Run the transport tests against the installed version');
  }

  return release;
}
