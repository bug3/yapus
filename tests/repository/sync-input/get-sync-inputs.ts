import ts from 'typescript';

const SYNCHRONOUS: readonly string[] = ['spawnSync', 'execFileSync', 'execSync'];
const INPUT = 'input';

// The calls of `text` that hand an input to a synchronous child of Node's
// own, as "<path>:<line>: <function>". Node's write of it can stall
// (hooks/shared/spawn/spawn-with-input.ts), so such a call goes through
// spawnWithInput or execWithInput. Limit: options built elsewhere and passed
// by name are not seen.
export function getSyncInputs(path: string, text: string): string[] {
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, false);

  return getCalls(file)
    .filter((call) => call.arguments.some((argument) => hasInput(argument)))
    .map((call) => {
      const { line } = file.getLineAndCharacterOfPosition(call.getStart(file));

      return `${ path }:${ String(line + 1) }: ${ call.expression.getText(file) }`;
    });
}

// The calls of the synchronous functions in and below the node.
function getCalls(node: ts.Node): ts.CallExpression[] {
  const calls: ts.CallExpression[] = [];

  ts.forEachChild(node, (child) => {
    calls.push(...getCalls(child));
  });

  return ts.isCallExpression(node) && ts.isIdentifier(node.expression)
    && SYNCHRONOUS.includes(node.expression.text) ? [node, ...calls] : calls;
}

function hasInput(argument: ts.Expression): boolean {
  return ts.isObjectLiteralExpression(argument) && argument.properties.some(({ name }) =>
    name !== undefined && ts.isIdentifier(name) && name.text === INPUT);
}
