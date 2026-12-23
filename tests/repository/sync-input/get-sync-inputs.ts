import ts from 'typescript';

const SYNCHRONOUS: readonly string[] = ['spawnSync', 'execFileSync', 'execSync'];
const INPUT = 'input';
// Names read through one another up to this depth, so a cycle ends.
const MAX_DEPTH = 5;

// The calls of `text` that hand an input to a synchronous child of Node's
// own, as "<path>:<line>: <function>". Node's write of it can stall
// (hooks/shared/spawn/spawn-with-input.ts), so such a call goes through
// spawnWithInput or execWithInput. Options are read where the call holds
// them, and through a constant or a declared function of the same file. Limit:
// options that an arrow function, a parameter or another file gives, and a
// call through the module's name, are not seen.
export function getSyncInputs(path: string, text: string): string[] {
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, false);
  const nodes = getNodes(file);

  return nodes
    .filter((node) => ts.isCallExpression(node))
    .filter(({ expression }) => ts.isIdentifier(expression)
      && SYNCHRONOUS.includes(expression.text))
    .filter((call) => call.arguments.some((argument) => holdsInput(argument, nodes, MAX_DEPTH)))
    .map((call) => {
      const { line } = file.getLineAndCharacterOfPosition(call.getStart(file));

      return `${ path }:${ String(line + 1) }: ${ call.expression.getText(file) }`;
    });
}

// The node and every node below it, in the order of the text.
function getNodes(node: ts.Node): ts.Node[] {
  const below: ts.Node[] = [];

  ts.forEachChild(node, (child) => {
    below.push(...getNodes(child));
  });

  return [node, ...below];
}

// Whether the expression gives an object with an input: a literal that names
// one or spreads such an object, a name the file gives such a value, or a
// call of a function of the file that returns one.
function holdsInput(expression: ts.Expression, nodes: readonly ts.Node[], depth: number): boolean {
  if (depth === 0) {
    return false;
  }

  const isHeld = (inner: ts.Expression): boolean => holdsInput(inner, nodes, depth - 1);

  if (ts.isAsExpression(expression) || ts.isSatisfiesExpression(expression)
    || ts.isParenthesizedExpression(expression)) {
    return isHeld(expression.expression);
  }

  if (ts.isObjectLiteralExpression(expression)) {
    return expression.properties.some((property) => ts.isSpreadAssignment(property)
      ? isHeld(property.expression)
      : ts.isIdentifier(property.name) && property.name.text === INPUT);
  }

  if (ts.isIdentifier(expression)) {
    return nodes.some((node) => ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)
      && node.name.text === expression.text && node.initializer !== undefined
      && isHeld(node.initializer));
  }

  return ts.isCallExpression(expression) && ts.isIdentifier(expression.expression)
    && getReturned(expression.expression.text, nodes).some(isHeld);
}

// What the function declarations of the name return.
function getReturned(name: string, nodes: readonly ts.Node[]): ts.Expression[] {
  return nodes
    .filter((node) => ts.isFunctionDeclaration(node) && node.name?.text === name)
    .flatMap(getNodes)
    .flatMap((node) => ts.isReturnStatement(node) && node.expression !== undefined
      ? [node.expression] : []);
}
