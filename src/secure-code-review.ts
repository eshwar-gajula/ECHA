import { extname, isAbsolute } from 'node:path';
import { isPrivateWorkspacePath } from './workspace-policy.js';
import ts from 'typescript-compiler';

export type SecurityReviewFinding = {
  path: string; line: number; rule: 'dynamic-code' | 'unsafe-html' | 'tls-verification-disabled' | 'shell-execution';
  severity: 'high' | 'review';
};

const extensions = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);
export function isSecurityReviewPath(path: unknown): path is string {
  return typeof path === 'string' && path.length > 0 && path.length <= 1000 && !isAbsolute(path) &&
    !/[\u0000-\u001f\u007f:]/u.test(path) && !path.split(/[\\/]/u).some(part => !part || part === '.' || part === '..') &&
    !isPrivateWorkspacePath(path) && extensions.has(extname(path).toLowerCase());
}

/** Conservative indicators for human review. Source lines and values never leave this function. */
export function reviewSource(path: string, source: string): SecurityReviewFinding[] {
  if (!isSecurityReviewPath(path) || Buffer.byteLength(source, 'utf8') > 65_536 || source.includes('\0')) throw new Error('INVALID_REVIEW_SOURCE');
  const findings: SecurityReviewFinding[] = [];
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const shellFunctions = new Set(['exec', 'execSync']);
  const childProcessNamespaces = new Set<string>();
  const shellLaunchers = new Set<string>();
  const vmNamespaces = new Set<string>();
  const vmExecutors = new Set<string>();
  const vmConstructors = new Set<string>();
  const vmMethods = new Set(['runInThisContext', 'runInNewContext', 'runInContext', 'compileFunction']);
  const isChildProcess = (name: string) => name === 'child_process' || name === 'node:child_process';
  const isVm = (name: string) => name === 'vm' || name === 'node:vm';
  const requiredChildProcess = (node: ts.Expression | undefined): boolean => !!node && ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) && node.expression.text === 'require' && node.arguments.length === 1 &&
    ts.isStringLiteral(node.arguments[0]!) && isChildProcess(node.arguments[0]!.text);
  const recordBinding = (original: string, local: string) => {
    if (['exec', 'execSync'].includes(original)) shellFunctions.add(local);
    if (['spawn', 'spawnSync', 'execFile', 'execFileSync', 'fork'].includes(original)) shellLaunchers.add(local);
  };
  const recordVmBinding = (original: string, local: string) => {
    if (vmMethods.has(original)) vmExecutors.add(local);
    if (original === 'Script' || original === 'SourceTextModule' || original === 'SyntheticModule') vmConstructors.add(local);
  };
  // Recognize common import and require aliases without loading workspace code.
  // This is a syntactic review aid and does not resolve arbitrary runtime bindings.
  for (const statement of file.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier) && isVm(statement.moduleSpecifier.text)) {
      const clause = statement.importClause;
      if (clause && !clause.isTypeOnly) {
        if (clause.name) vmNamespaces.add(clause.name.text);
        const bindings = clause.namedBindings;
        if (bindings && ts.isNamespaceImport(bindings)) vmNamespaces.add(bindings.name.text);
        if (bindings && ts.isNamedImports(bindings)) for (const binding of bindings.elements) {
          if (!binding.isTypeOnly) recordVmBinding((binding.propertyName ?? binding.name).text, binding.name.text);
        }
      }
    }
    if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) {
      const init = declaration.initializer;
      if (!init || !ts.isCallExpression(init) || !ts.isIdentifier(init.expression) || init.expression.text !== 'require' ||
          init.arguments.length !== 1 || !ts.isStringLiteral(init.arguments[0]!) || !isVm(init.arguments[0]!.text)) continue;
      if (ts.isIdentifier(declaration.name)) vmNamespaces.add(declaration.name.text);
      if (ts.isObjectBindingPattern(declaration.name)) for (const binding of declaration.name.elements) {
        if (!binding.dotDotDotToken && ts.isIdentifier(binding.name) && (!binding.propertyName || ts.isIdentifier(binding.propertyName) || ts.isStringLiteral(binding.propertyName))) {
          recordVmBinding(binding.propertyName ? binding.propertyName.text : binding.name.text, binding.name.text);
        }
      }
    }
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier) && isChildProcess(statement.moduleSpecifier.text)) {
      const clause = statement.importClause;
      if (!clause || clause.isTypeOnly) continue;
      if (clause.name) childProcessNamespaces.add(clause.name.text);
      const bindings = clause.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) childProcessNamespaces.add(bindings.name.text);
      if (bindings && ts.isNamedImports(bindings)) for (const binding of bindings.elements) {
        if (!binding.isTypeOnly) recordBinding((binding.propertyName ?? binding.name).text, binding.name.text);
      }
    }
    if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) {
      if (!requiredChildProcess(declaration.initializer)) continue;
      if (ts.isIdentifier(declaration.name)) childProcessNamespaces.add(declaration.name.text);
      if (ts.isObjectBindingPattern(declaration.name)) for (const binding of declaration.name.elements) {
        if (!binding.dotDotDotToken && ts.isIdentifier(binding.name) && (!binding.propertyName || ts.isIdentifier(binding.propertyName) || ts.isStringLiteral(binding.propertyName))) {
          recordBinding(binding.propertyName ? binding.propertyName.text : binding.name.text, binding.name.text);
        }
      }
    }
  }
  const property = (node: ts.Expression): { object: ts.Expression; name: string } | undefined => {
    if (ts.isPropertyAccessExpression(node)) return { object: node.expression, name: node.name.text };
    if (ts.isElementAccessExpression(node) && node.argumentExpression && ts.isStringLiteral(node.argumentExpression)) {
      return { object: node.expression, name: node.argumentExpression.text };
    }
    return undefined;
  };
  const isIdentifierNamed = (node: ts.Expression, name: string) => ts.isIdentifier(node) && node.text === name;
  // Parenthesized and comma expressions are common ways to invoke eval indirectly.
  const unwrap = (node: ts.Expression): ts.Expression => {
    while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) ||
      (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.CommaToken)) {
      node = ts.isBinaryExpression(node) ? node.right : node.expression;
    }
    return node;
  };
  const isVmMember = (node: ts.Expression, members: ReadonlySet<string>) => {
    const access = property(node);
    return !!access && ts.isIdentifier(access.object) && vmNamespaces.has(access.object.text) && members.has(access.name);
  };
  const add = (node: ts.Node, rule: SecurityReviewFinding['rule'], severity: SecurityReviewFinding['severity']) => {
    if (findings.length >= 100) return;
    const line = file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
    if (!findings.some(finding => finding.line === line && finding.rule === rule)) findings.push({ path, line, rule, severity });
  };
  const visit = (node: ts.Node): void => {
    if (findings.length >= 100) return;
    if (ts.isCallExpression(node)) {
      const expression = unwrap(node.expression);
      const access = property(expression);
      const globalCall = access && isIdentifierNamed(access.object, 'globalThis') ? access.name : undefined;
      if ((ts.isIdentifier(expression) && ['eval', 'Function'].includes(expression.text)) ||
          (globalCall && ['eval', 'Function'].includes(globalCall)) ||
          (ts.isIdentifier(expression) && vmExecutors.has(expression.text)) || isVmMember(expression, vmMethods) ||
          (ts.isIdentifier(expression) && ['setTimeout', 'setInterval'].includes(expression.text) && node.arguments[0] &&
            (ts.isStringLiteralLike(node.arguments[0]) || ts.isTemplateExpression(node.arguments[0])))) add(node, 'dynamic-code', 'high');
      const htmlCall = access?.name === 'insertAdjacentHTML' ||
        (access && ['write', 'writeln'].includes(access.name) && isIdentifierNamed(access.object, 'document')) ||
        (access?.name === 'setAttribute' && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0]) && node.arguments[0].text.toLowerCase() === 'srcdoc');
      if (htmlCall) add(node, 'unsafe-html', 'review');
      const name = ts.isIdentifier(expression) ? expression.text :
        access && ts.isIdentifier(access.object) && childProcessNamespaces.has(access.object.text) ? access.name : undefined;
      if (name && (shellFunctions.has(name) || (access && ['exec', 'execSync'].includes(name)))) add(node, 'shell-execution', 'review');
      const launcher = name && (shellLaunchers.has(name) || (access && ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'fork'].includes(name)));
      if (launcher && node.arguments.slice(1).some(argument => ts.isObjectLiteralExpression(argument) && argument.properties.some(option =>
        ts.isPropertyAssignment(option) && (ts.isIdentifier(option.name) || ts.isStringLiteral(option.name)) &&
        option.name.text === 'shell' && (option.initializer.kind === ts.SyntaxKind.TrueKeyword || ts.isStringLiteral(option.initializer))))) {
        add(node, 'shell-execution', 'review');
      }
    }
    if (ts.isNewExpression(node)) {
      const expression = unwrap(node.expression);
      const access = property(expression);
      if ((ts.isIdentifier(expression) && (expression.text === 'Function' || vmConstructors.has(expression.text))) ||
          (access && isIdentifierNamed(access.object, 'globalThis') && access.name === 'Function') ||
          isVmMember(expression, new Set(['Script', 'SourceTextModule', 'SyntheticModule']))) add(node, 'dynamic-code', 'high');
    }
    if (ts.isJsxAttribute(node) && ['dangerouslySetInnerHTML', 'srcDoc'].includes(node.name.getText(file))) add(node, 'unsafe-html', 'review');
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ['innerHTML', 'outerHTML', 'srcdoc'].includes(property(node.left)?.name ?? '')) add(node, 'unsafe-html', 'review');
    if (ts.isPropertyAssignment(node) && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) &&
        node.name.text === 'rejectUnauthorized' && node.initializer.kind === ts.SyntaxKind.FalseKeyword) add(node, 'tls-verification-disabled', 'high');
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isStringLiteral(node.right) && node.right.text === '0') {
      const env = property(node.left);
      const process = env && property(env.object);
      if (env?.name === 'NODE_TLS_REJECT_UNAUTHORIZED' && process?.name === 'env' && isIdentifierNamed(process.object, 'process')) {
        add(node, 'tls-verification-disabled', 'high');
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return findings;
}
