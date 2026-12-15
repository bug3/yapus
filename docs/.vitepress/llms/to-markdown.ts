import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

// A front matter block at the start of a file, with the blank lines after it.
const FRONT_MATTER = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n)+/u;
// VitePress's include, `<!--@include: <path>-->` or `<!--@include: <path>#<region>-->`.
const INCLUDE = /<!--\s*@include:\s*(.*?)\s*-->/gu;
const INCLUDE_TARGET = new RegExp(INCLUDE.source, 'u');
const REGION_NAME = /#([\w-]+)$/u;
// A region marker line as Markdown writes it: `<!-- #region <name> -->`.
const REGION_MARKER = /^<!-- #(?:end)?region [\w-]+ -->$/u;
const LINE_BREAK = /\r?\n/u;

// Turns a page's source into the Markdown a reader sees: the page's front
// matter dropped and each include replaced by the text it shows, read from
// the file it names relative to `file`, the path the source was read from.
// A missing file or region throws, so no copy keeps a raw include line or
// lacks text the page shows.
export function toMarkdown(source: string, file: string): string {
  return resolveIncludes(source.replace(FRONT_MATTER, ''), file);
}

function resolveIncludes(source: string, file: string): string {
  return source.replace(INCLUDE, (include: string) => readInclude(include, file));
}

// The text an include line shows, with the includes inside it resolved.
function readInclude(include: string, file: string): string {
  const target = INCLUDE_TARGET.exec(include)?.[1] ?? '';
  const regionName = REGION_NAME.exec(target)?.[1];
  const includedFile = join(
    dirname(file),
    regionName === undefined ? target : target.slice(0, -regionName.length - 1),
  );
  const content = readFileSync(includedFile, 'utf8').replace(FRONT_MATTER, '');
  const shown = regionName === undefined ? content : cutRegion(content, regionName, includedFile);
  const lines = shown.split(LINE_BREAK).filter((line) => !REGION_MARKER.test(line.trim()));

  return resolveIncludes(lines.join('\n'), includedFile);
}

function cutRegion(content: string, regionName: string, file: string): string {
  const lines = content.split(LINE_BREAK).map((line) => line.trim());
  const start = lines.indexOf(`<!-- #region ${ regionName } -->`);
  const end = lines.indexOf(`<!-- #endregion ${ regionName } -->`);

  if (start === -1 || end < start) {
    throw new Error(`${ file } has no region ${ regionName }`);
  }

  return content.split(LINE_BREAK).slice(start + 1, end).join('\n');
}
