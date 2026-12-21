import ts from 'typescript-compiler';

export type WorkspaceSymbol = { name: string; kind: 'function' | 'class' | 'interface' | 'type' | 'enum' | 'variable' | 'method' | 'property'; line: number };

/** Extract declaration names and locations without evaluating source or returning source text. */
export function parseWorkspaceSymbols(path: string, source: string): { symbols: WorkspaceSymbol[]; truncated: boolean } {
  if (path.length > 1000 || Buffer.byteLength(source) > 65_536 || source.includes('\0')) throw new Error('INVALID_SYMBOL_SOURCE');
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const symbols: WorkspaceSymbol[] = [];
  let truncated = false;
  const add = (name: import('typescript-compiler').Node | undefined, kind: WorkspaceSymbol['kind']) => {
    if (!name || !ts.isIdentifier(name) || name.text.length > 128) return;
    if (symbols.length >= 256) { truncated = true; return; }
    symbols.push({ name: name.text, kind, line: file.getLineAndCharacterOfPosition(name.getStart(file)).line + 1 });
  };
  const visit = (node: import('typescript-compiler').Node): void => {
    if (symbols.length >= 256) { truncated = true; return; }
    if (ts.isFunctionDeclaration(node)) add(node.name, 'function');
    else if (ts.isClassDeclaration(node)) add(node.name, 'class');
    else if (ts.isInterfaceDeclaration(node)) add(node.name, 'interface');
    else if (ts.isTypeAliasDeclaration(node)) add(node.name, 'type');
    else if (ts.isEnumDeclaration(node)) add(node.name, 'enum');
    else if (ts.isVariableDeclaration(node)) add(node.name, 'variable');
    else if (ts.isMethodDeclaration(node) || ts.isMethodSignature(node)) add(node.name, 'method');
    else if (ts.isPropertyDeclaration(node) || ts.isPropertySignature(node)) add(node.name, 'property');
    ts.forEachChild(node, visit);
  };
  visit(file);
  return { symbols, truncated };
}
