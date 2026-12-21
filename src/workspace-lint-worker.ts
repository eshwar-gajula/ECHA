import { parentPort, workerData } from 'node:worker_threads';
import ts from 'typescript-compiler';
import type { SourceDiagnostic } from './workspace-validation.js';

// Fixed, deterministic rules over captured source. Project configuration and
// plugins are never loaded and workspace code is never executed.
const { files } = workerData as { files: Record<string, string> };
const diagnostics: SourceDiagnostic[] = [];
let truncated = false;
for (const [path, text] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
  if (/\.d\.(?:ts|mts|cts)$/iu.test(path)) continue;
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const report = (node: ts.Node, code: number, message: string, severity: 'error' | 'warning') => {
    if (diagnostics.length >= 200) { truncated = true; return; }
    const position = source.getLineAndCharacterOfPosition(node.getStart(source));
    diagnostics.push({ path, line: position.line + 1, column: position.character + 1, code, message, severity });
  };
  const asyncCallback = (expression: ts.Expression | undefined) => {
    if (!expression) return false;
    while (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) || ts.isNonNullExpression(expression)) {
      expression = expression.expression;
    }
    return (ts.isArrowFunction(expression) || ts.isFunctionExpression(expression)) &&
      !!expression.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.AsyncKeyword);
  };
  const visit = (node: ts.Node): void => {
    if (truncated) return;
    if (node.kind === ts.SyntaxKind.DebuggerStatement) report(node, 90001, 'Remove the debugger statement.', 'error');
    if (node.kind === ts.SyntaxKind.AnyKeyword) report(node, 90002, 'Use a specific type or unknown instead of any.', 'warning');
    if (ts.isVariableDeclarationList(node) && !(node.flags & ts.NodeFlags.BlockScoped)) {
      report(node, 90003, 'Use let or const instead of var.', 'warning');
    }
    if (ts.isBinaryExpression(node) && (node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsToken ||
        node.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsToken)) {
      report(node.operatorToken, 90004, 'Use strict equality or inequality.', 'warning');
    }
    if (ts.isCallExpression(node)) {
      const expression = node.expression;
      const method = ts.isPropertyAccessExpression(expression) ? expression.name.text :
        ts.isElementAccessExpression(expression) && expression.argumentExpression && ts.isStringLiteralLike(expression.argumentExpression)
          ? expression.argumentExpression.text : undefined;
      if (method === 'forEach' && asyncCallback(node.arguments[0])) {
        report(node.arguments[0]!, 90005, 'forEach does not await async callbacks. Use an awaited loop or Promise.all.', 'warning');
      }
    }
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'Promise' &&
        asyncCallback(node.arguments?.[0])) {
      report(node.arguments![0]!, 90006, 'An async Promise executor can hide rejected promises. Use a synchronous executor.', 'error');
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}
parentPort!.postMessage({ diagnostics, truncated });
