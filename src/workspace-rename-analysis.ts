import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import ts from 'typescript-compiler';

export type WorkspaceRenameEdit = { path: string; originalSha256: string; start: number; length: number; oldText: string; newText: string };
export type WorkspaceRenamePreview = { edits: WorkspaceRenameEdit[]; diagnostics: { baselineErrors: number; resultingErrors: number; introducedErrors: number } };

export function validRenameIdentifier(name: unknown): name is string {
  if (typeof name !== 'string' || !/^[A-Za-z_$][A-Za-z0-9_$]{0,127}$/u.test(name)) return false;
  const scanner = ts.createScanner(ts.ScriptTarget.ES2022, false, ts.LanguageVariant.Standard, name);
  return scanner.scan() === ts.SyntaxKind.Identifier && scanner.scan() === ts.SyntaxKind.EndOfFileToken;
}

/** Produce a complete bounded preview over captured sources. No files are written.
 * Reject existing names conservatively to avoid introducing lexical collisions. */
export function analyzeWorkspaceRename(files: Readonly<Record<string, string>>, input: { path: string; line: number; column: number; newName: string }): WorkspaceRenamePreview {
  if (!validRenameIdentifier(input.newName)) throw new Error('WORKSPACE_RENAME_INVALID');
  const sources = new Map(Object.entries(files).map(([path, text]) => ['/workspace/' + path, text]));
  const normalize = (path: string) => posix.normalize(path.replaceAll('\\', '/'));
  const options: import('typescript-compiler').CompilerOptions = { target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, jsx: ts.JsxEmit.Preserve,
    allowJs: true, noLib: true, types: [], strict: true, checkJs: true };
  let version = 0;
  const host: import('typescript-compiler').LanguageServiceHost = {
    getCompilationSettings: () => options, getScriptFileNames: () => [...sources.keys()], getScriptVersion: () => String(version),
    getScriptSnapshot: path => { const text = sources.get(normalize(path)); return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text); },
    getCurrentDirectory: () => '/workspace', getDefaultLibFileName: () => '/unavailable-lib.d.ts',
    fileExists: path => sources.has(normalize(path)), readFile: path => sources.get(normalize(path)),
    directoryExists: path => normalize(path) === '/workspace' || [...sources.keys()].some(key => key.startsWith(normalize(path).replace(/\/$/u, '') + '/')),
    getDirectories: () => [], realpath: normalize, useCaseSensitiveFileNames: () => true
  };
  const service = ts.createLanguageService(host);
  try {
    const path = '/workspace/' + input.path;
    const file = service.getProgram()?.getSourceFile(path);
    if (!file) throw new Error('WORKSPACE_RENAME_TARGET_NOT_FOUND');
    const starts = file.getLineStarts(), start = starts[input.line - 1], end = starts[input.line] ?? file.end;
    if (start === undefined || input.column < 1 || start + input.column - 1 >= end) throw new Error('WORKSPACE_RENAME_TARGET_NOT_FOUND');
    const position = start + input.column - 1;
    const info = service.getRenameInfo(path, position, { allowRenameOfImportPath: false });
    if (!info.canRename || info.fileToRename || info.kind === ts.ScriptElementKind.string || info.displayName === input.newName) {
      throw new Error('WORKSPACE_RENAME_TARGET_NOT_FOUND');
    }
    for (const source of service.getProgram()!.getSourceFiles()) {
      if (!sources.has(normalize(source.fileName))) continue;
      let collision = false;
      const visit = (node: import('typescript-compiler').Node): void => {
        if (collision) return;
        if (ts.isIdentifier(node) && node.text === input.newName) { collision = true; return; }
        ts.forEachChild(node, visit);
      };
      visit(source);
      if (collision) throw new Error('WORKSPACE_RENAME_COLLISION');
    }
    const locations = service.findRenameLocations(path, position, false, false, true);
    if (!locations?.length) throw new Error('WORKSPACE_RENAME_TARGET_NOT_FOUND');
    if (locations.length > 100) throw new Error('WORKSPACE_RENAME_LIMIT');
    const edits: WorkspaceRenameEdit[] = [];
    for (const location of locations) {
      const name = normalize(location.fileName), source = sources.get(name);
      if (source === undefined || !name.startsWith('/workspace/')) throw new Error('WORKSPACE_RENAME_TARGET_NOT_FOUND');
      const { start, length } = location.textSpan;
      if (start < 0 || length < 1 || start + length > source.length) throw new Error('WORKSPACE_RENAME_TARGET_NOT_FOUND');
      edits.push({ path: name.slice('/workspace/'.length), originalSha256: createHash('sha256').update(source, 'utf8').digest('hex'),
        start, length, oldText: source.slice(start, start + length), newText: (location.prefixText ?? '') + input.newName + (location.suffixText ?? '') });
    }
    edits.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : b.start - a.start);
    for (let i = 1; i < edits.length; i++) {
      const previous = edits[i - 1]!, current = edits[i]!;
      if (previous.path === current.path && current.start + current.length > previous.start) throw new Error('WORKSPACE_RENAME_LIMIT');
    }
    // Compare errors on the captured project before and after the proposed
    // edits. Match by file, code and message so shifted lines do not create
    // spurious errors. Messages stay inside the worker and never enter output.
    const diagnosticKeys = () => {
      const keys = new Map<string, number>();
      let count = 0;
      for (const name of sources.keys()) {
        for (const diagnostic of [...service.getSyntacticDiagnostics(name), ...service.getSemanticDiagnostics(name)]) {
          if (diagnostic.category !== ts.DiagnosticCategory.Error) continue;
          if (++count > 1000) throw new Error('WORKSPACE_RENAME_LIMIT');
          const key = createHash('sha256').update(JSON.stringify([name, diagnostic.code,
            ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')])).digest('hex');
          keys.set(key, (keys.get(key) ?? 0) + 1);
        }
      }
      return { keys, count };
    };
    const baseline = diagnosticKeys();
    for (const edit of edits) {
      const name = '/workspace/' + edit.path, source = sources.get(name)!;
      sources.set(name, source.slice(0, edit.start) + edit.newText + source.slice(edit.start + edit.length));
    }
    version++;
    const resulting = diagnosticKeys();
    let introducedErrors = 0;
    for (const [key, count] of resulting.keys) introducedErrors += Math.max(0, count - (baseline.keys.get(key) ?? 0));
    return { edits, diagnostics: { baselineErrors: baseline.count, resultingErrors: resulting.count, introducedErrors } };
  } finally { service.dispose(); }
}
