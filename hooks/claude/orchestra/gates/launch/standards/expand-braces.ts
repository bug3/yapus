const BRACES = /^(.*?)\{([^{}]*)\}(.*)$/u;
// The most paths one with braces is read as, so that many choices cannot hold up
// the launch.
const MAX_CHOICES = 100;

// The path once for each choice of its braces, or as it is written when there
// are more than MAX_CHOICES.
export function expandBraces(path: string): string[] {
  let paths = [path];

  while (paths.some((open) => BRACES.test(open))) {
    paths = paths.flatMap(expandFirst);

    if (paths.length > MAX_CHOICES) {
      return [path];
    }
  }

  return paths;
}

// The path once for each choice of the first braces that hold no others.
function expandFirst(path: string): string[] {
  const [, head = '', choices, tail = ''] = BRACES.exec(path) ?? [];

  return choices === undefined
    ? [path]
    : choices.split(',').map((choice) => `${ head }${ choice }${ tail }`);
}
