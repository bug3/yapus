const FILE_TYPE = /\.([a-z][a-z\d]*)$/iu;

// The file type a name or a glob ends in, or undefined when it ends in none.
export function getFileType(path: string): string | undefined {
  return FILE_TYPE.exec(path)?.[1];
}
