import { join } from 'node:path';

// The project's Claude folder, relative to the adopter's repository root.
const CLAUDE_DIRECTORY = '.claude';

// Where the project setup sits, relative to the adopter's repository root.
export function getProjectDirectory(): string {
  return `${ CLAUDE_DIRECTORY }/yapus/ordo`;
}

// Where the project's local Claude settings sit, relative to the adopter's
// repository root.
export function getProjectSettingsPath(): string {
  return join(CLAUDE_DIRECTORY, 'settings.local.json');
}
