import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SOURCE } from './resolve-plugins.ts';

export interface Skill {
  readonly name: string;
  readonly program: string;
  readonly description?: string;
  readonly guidance?: string;
}

export function writeSkills(plugin: string, root: string, skills: readonly Skill[]): void {
  for (const skill of skills) {
    const { name, program, guidance } = skill;
    const description = skill.description ?? readDescription(plugin, name);
    const directory = join(root, 'skills', name);
    const lines = [
      '---', `name: ${ name }`, `description: ${ JSON.stringify(description) }`, '---', '',
      `Use the installed ${ plugin } program for this request.`,
      `Resolve \`../../${ program }\` relative to this SKILL.md file's directory.`,
      'Keep the working directory in the current project.',
      `Run Node with that absolute program path, then the argument \`${ name }\`.`,
      guidance ?? 'Show the program output and report a refusal without changing the request.',
      '',
    ];

    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, 'SKILL.md'), lines.join('\n'));
  }
}

function readDescription(plugin: string, name: string): string {
  const path = join(SOURCE, 'plugins', plugin, 'skills', name, 'SKILL.md');
  const description = /^description: (.+)$/m.exec(readFileSync(path, 'utf8'))?.[1];

  if (description === undefined) {
    throw new Error(`No description for ${ plugin }/${ name }`);
  }

  return description.replace(/^"|"$/g, '');
}
