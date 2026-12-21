import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript-compiler';

// Pure contracts and policies must remain independent of storage, HTTP and providers.
export const domainModules = [
  'json-schema', 'specialists', 'schedule-time', 'quiet-hours', 'workspace-policy',
  'secret-redaction', 'artifact-verification-contracts', 'agent-assignments',
  'agent-supervisor', 'agent-supervisor-recovery', 'agent-supervisor-synthesis',
  'task-plan', 'api-schemas', 'project-memory-contract'
];
const allowedExternal = new Set(['typebox', 'typebox/value', 'node:crypto', 'node:path']);

export function inspectDomainImports(sources) {
  const errors = [], edges = new Map();
  for (const [name, source] of sources) {
    const file = ts.createSourceFile(name + '.ts', source, ts.ScriptTarget.Latest, true);
    const dependencies = [];
    const check = (specifier, node) => {
      const line = file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
      if (allowedExternal.has(specifier)) return;
      const local = /^\.\/([a-z0-9-]+)\.js$/u.exec(specifier)?.[1];
      if (local && sources.has(local)) { dependencies.push(local); return; }
      errors.push({ module: name, line, reason: 'DEPENDENCY_OUTSIDE_DOMAIN', specifier });
    };
    const visit = node => {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        check(node.moduleSpecifier.text, node);
      } else if (ts.isImportTypeNode(node)) {
        if (ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) check(node.argument.literal.text, node);
        else errors.push({ module: name, line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1, reason: 'DYNAMIC_DEPENDENCY' });
      } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
        if (node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0])) check(node.arguments[0].text, node);
        else errors.push({ module: name, line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1, reason: 'DYNAMIC_DEPENDENCY' });
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
    edges.set(name, dependencies);
  }
  const visiting = new Set(), visited = new Set();
  function walk(name, path) {
    if (visiting.has(name)) { errors.push({ module: name, reason: 'DOMAIN_CYCLE', path: [...path, name] }); return; }
    if (visited.has(name)) return;
    visiting.add(name);
    for (const dependency of edges.get(name) ?? []) walk(dependency, [...path, name]);
    visiting.delete(name); visited.add(name);
  }
  for (const name of edges.keys()) walk(name, []);
  return errors;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src');
  const sources = new Map(domainModules.map(name => [name, readFileSync(resolve(root, name + '.ts'), 'utf8')]));
  const errors = inspectDomainImports(sources);
  process.stdout.write(JSON.stringify({ checkedModules: sources.size, errors }, null, 2) + '\n');
  if (errors.length) process.exitCode = 1;
}
