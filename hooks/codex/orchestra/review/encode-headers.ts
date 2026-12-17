const FILE = String.raw`(?<=^|\n)diff --git a/([^\s"\\]+) b/\1\n`;
const HASH = '[0-9a-f]{4,64}';
const MODE = '(?:100644|100755|120000|160000)';
const HUNK = String.raw`\n\+\+\+ b/\1\n(?=@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@)`;
const SAME = new RegExp(
  String.raw`${ FILE }(index ${ HASH }\.\.${ HASH } ${ MODE }\n)--- a/\1${ HUNK }`, 'g',
);
const NEW = new RegExp(
  String.raw`${ FILE }(new file mode ${ MODE }\nindex 0{4,64}\.\.${ HASH }\n)`
    + String.raw`--- /dev/null${ HUNK }`,
  'g',
);
const SHORT = /(?<=^|\n)diff (same|new) ([^\s"\\]+)\n(?:new file mode \d+\n)?index [^\n]+\n/g;

function restore(header: string, kind: string, path: string): string {
  const metadata = header.slice(header.indexOf('\n') + 1);
  const before = kind === 'new' ? '/dev/null' : `a/${ path }`;

  return `diff --git a/${ path } b/${ path }\n${ metadata }--- ${ before }\n+++ b/${ path }\n`;
}

export function encodeHeaders(raw: string): string {
  const text = raw.replaceAll(SAME, 'diff same $1\n$2').replaceAll(NEW, 'diff new $1\n$2');

  return text.replaceAll(SHORT, restore) === raw ? text : raw;
}

export function headerNotes(text: string): readonly string[] {
  return text.search(SHORT) < 0 ? [] : [
    'Compact Git headers use "diff same PATH" for a/PATH to b/PATH and '
      + '"diff new PATH" for /dev/null to b/PATH. Mode and index lines remain in place. '
      + 'Each line stands for the repeated Git path headers. Every hunk is unchanged.',
  ];
}
