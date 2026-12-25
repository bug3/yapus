const NEW_FILE = '+++ b/';
const BINARY_FILE = /^Binary files \/dev\/null and b\/(.+) differ$/u;
const ADDED_LINES = /^@@ -0,0 \+1(?:,(\d+))? @@/u;

// The text of each file of a diff that only adds files, shown without context
// lines, by its path. A binary file has no text, and an empty one is left out.
export function readAddedFiles(diff: string): Map<string, string | undefined> {
  const files = new Map<string, string | undefined>();
  const lines = diff.split('\n');
  let path = '';

  for (const [index, line] of lines.entries()) {
    const added = ADDED_LINES.exec(line);
    const binary = BINARY_FILE.exec(line)?.[1];

    if (binary !== undefined) {
      files.set(binary, undefined);
    } else if (line.startsWith(NEW_FILE)) {
      // Git ends a path that holds a space with a tab.
      path = line.slice(NEW_FILE.length).replace(/\t$/u, '');
    } else if (added !== null) {
      files.set(path, lines.slice(index + 1, index + 1 + Number(added[1] ?? 1))
        .map((text) => `${ text.slice(1) }\n`).join(''));
    }
  }

  return files;
}
