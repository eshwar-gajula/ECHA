import { posix } from 'node:path';
import ts from 'typescript-compiler';

export type WorkspaceReference = { path: string; line: number; column: number; declaration: boolean };

/** Resolve one identifier against captured sources only. No project config,
 * libraries, plugins or workspace code are loaded. Run in a bounded worker. */
export function analyzeWorkspaceReferences(files: Readonly<Record<string, string>>, input: { path: string; line: number; column: number; limit?: number }) {
  const sources = new Map(Object.entries(files).map(([path, text]) => ['/workspace/' + path, text]));
  const normalize = (path: string) => posix.normalize(path.replaceAll('\\', '/'));
  const options: import('typescript-compiler').CompilerOptions = { target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, jsx: ts.JsxEmit.Preserve,
    allowJs: true, noLib: true, types: [] };
  const host: import('typescript-compiler').CompilerHost = {
    getSourceFile: (path, version) => { const text = sources.get(normalize(path)); return text === undefined ? undefined : ts.createSourceFile(normalize(path), text, version, true); },
    getDefaultLibFileName: () => '/unavailable-lib.d.ts', writeFile: () => {}, getCurrentDirectory: () => '/workspace', getDirectories: () => [],
    directoryExists: path => normalize(path) === '/workspace' || [...sources.keys()].some(key => key.startsWith(normalize(path).replace(/\/$/u, '') + '/')),
    fileExists: path => sources.has(normalize(path)), readFile: path => sources.get(normalize(path)),
    getCanonicalFileName: normalize, useCaseSensitiveFileNames: () => true, getNewLine: () => '\n', realpath: normalize
  };
  const program = ts.createProgram([...sources.keys()], options, host);
  const checker = program.getTypeChecker();
  const target = program.getSourceFile('/workspace/' + input.path);
  if (!target) throw new Error('WORKSPACE_REFERENCE_TARGET_NOT_FOUND');
  const starts = target.getLineStarts();
  const start = starts[input.line - 1], end = starts[input.line] ?? target.end;
  if (start === undefined || input.column < 1 || start + input.column - 1 >= end) throw new Error('WORKSPACE_REFERENCE_TARGET_NOT_FOUND');
  const position = start + input.column - 1;
  let identifier: import('typescript-compiler').Identifier | undefined;
  const at = (node: import('typescript-compiler').Node): void => {
    if (position < node.getStart(target) || position >= node.end) return;
    if (ts.isIdentifier(node)) identifier = node;
    else ts.forEachChild(node, at);
  };
  at(target);
  const symbolAt = (node: import('typescript-compiler').Identifier) => {
    const symbol = ts.isShorthandPropertyAssignment(node.parent)
      ? checker.getShorthandAssignmentValueSymbol(node.parent) : checker.getSymbolAtLocation(node);
    const resolved = symbol && (symbol.flags & ts.SymbolFlags.Alias) ? checker.getAliasedSymbol(symbol) : symbol;
    return resolved ? checker.getExportSymbolOfSymbol(resolved) : undefined;
  };
  const symbol = identifier && symbolAt(identifier);
  if (!symbol || !symbol.declarations?.some(declaration => sources.has(normalize(declaration.getSourceFile().fileName)))) {
    throw new Error('WORKSPACE_REFERENCE_TARGET_NOT_FOUND');
  }
  const references: WorkspaceReference[] = [];
  const limit = input.limit ?? 50;
  let truncated = false;
  for (const file of [...program.getSourceFiles()].sort((a, b) => a.fileName < b.fileName ? -1 : a.fileName > b.fileName ? 1 : 0)) {
    if (!sources.has(normalize(file.fileName))) continue;
    const visit = (node: import('typescript-compiler').Node): void => {
      if (truncated) return;
      if (ts.isIdentifier(node) && symbolAt(node) === symbol) {
        if (references.length >= limit) { truncated = true; return; }
        const location = file.getLineAndCharacterOfPosition(node.getStart(file));
        references.push({ path: normalize(file.fileName).slice('/workspace/'.length), line: location.line + 1, column: location.character + 1,
          declaration: !!symbol.declarations?.some(declaration => declaration === node.parent) });
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  return { references, truncated };
}
