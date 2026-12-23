export interface PatchFile {
  readonly before: string;
  readonly after: string;
  readonly added: readonly string[];
  readonly isAdded: boolean;
  readonly isDeleted: boolean;
}

export function patchFiles(command: string): PatchFile[] {
  // The patch tool accepts blank lines before the header; other lines keep their place.
  const lines = command.replaceAll('\r\n', '\n').replace(/^(?:[ \t]*\n)+/, '').trimEnd()
    .split('\n');

  if (lines[0] !== '*** Begin Patch' || lines.at(-1) !== '*** End Patch') {
    return [];
  }

  const starts = lines.flatMap((line, index) => {
    const match = /^\*\*\* (Add|Update|Delete) File: (.+)$/.exec(line);

    return match === null ? [] : [{
      index, isAdded: match[1] === 'Add', isDeleted: match[1] === 'Delete',
      path: match[2] ?? '',
    }];
  });

  return starts.map(({ index, path, isAdded, isDeleted }, position) => {
    const block = lines.slice(index + 1, starts[position + 1]?.index);
    const move = /^\*\*\* Move to: (.+)$/.exec(block[0] ?? '');

    return {
      before: path, after: move?.[1] ?? path, isAdded, isDeleted,
      added: block.filter((line) => line.startsWith('+')).map((line) => line.slice(1)),
    };
  });
}
