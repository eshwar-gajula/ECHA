import { posix } from 'node:path';
import ts from 'typescript-compiler';

/** Prepare self-contained classic-JSX modules for the pinned Node test image.
 * Only captured strings are read. No workspace configuration, plugins or packages
 * are loaded, and no generated code is executed on the host. */
export function prepareWorkspaceTestTsx(files: Readonly<Record<string, string>>): Record<string, string> {
  const entries = Object.entries(files);
  if (entries.length > 128 || entries.reduce((sum, [, text]) => sum + Buffer.byteLength(text), 0) > 4 * 1024 * 1024 ||
      entries.some(([path, text]) => !/^[a-zA-Z0-9_. /-]+$/u.test(path) || path.length > 1000 ||
        path.split('/').some(part => !part || part === '.' || part === '..') || Buffer.byteLength(text) > 65_536 || text.includes('\0'))) {
    throw new Error('INVALID_TEST_SNAPSHOT');
  }
  const tsx = new Map(entries.filter(([path]) => /\.tsx$/iu.test(path)).map(([path]) => [path, path + '.mjs']));
  for (const output of tsx.values()) if (Object.hasOwn(files, output)) throw new Error('TEST_TSX_OUTPUT_COLLISION');
  const prepared: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const [path, source] of entries) {
    if (!/\.(?:[cm]?js|[cm]?ts|tsx)$/iu.test(path)) { prepared[path] = source; continue; }
    const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
    const edits: Array<{ start: number; end: number; replacement: string }> = [];
    const inspect = (literal: import('typescript-compiler').StringLiteralLike, requireCall: boolean) => {
      const specifier = literal.text;
      if (/^\.\.?\//u.test(specifier) && !specifier.includes('\\') && /\.(?:js|mjs|cjs)$/iu.test(specifier)) {
        const target = posix.normalize(posix.join(posix.dirname(path), specifier));
        // NodeNext source imports name the emitted file. Prefer a real captured
        // JavaScript file; otherwise resolve only an unambiguous captured source.
        if (!Object.hasOwn(files, target)) {
          const stem = target.replace(/\.(?:js|mjs|cjs)$/iu, '');
          const extension = target.slice(stem.length).toLowerCase();
          const candidates = extension === '.js' ? [stem + '.ts', stem + '.tsx'] :
            extension === '.mjs' ? [stem + '.mts'] : [stem + '.cts'];
          const found = candidates.filter(candidate => Object.hasOwn(files, candidate));
          if (found.length > 1) throw new Error('TEST_TSX_IMPORT_UNSUPPORTED');
          const source = found[0];
          if (source) {
            if (requireCall && tsx.has(source)) throw new Error('TEST_TSX_IMPORT_UNSUPPORTED');
            const rewritten = specifier.slice(0, -extension.length) + (tsx.has(source) ? '.tsx.mjs' : source.slice(stem.length));
            edits.push({ start: literal.getStart(file), end: literal.end, replacement: JSON.stringify(rewritten) });
          }
        }
        return;
      }
      // Bundler-style projects commonly omit extensions on relative imports.
      // Resolve exclusively against captured inputs, including directory indexes.
      // Reject ambiguity instead of choosing a file that may differ from the
      // project's configured resolver. Bare package imports remain untouched.
      if (/^\.\.?(?:\/|$)/u.test(specifier) && !specifier.includes('\\') &&
          !/[?#]/u.test(specifier) && !/\.(?:[cm]?js|[cm]?ts|tsx)$/iu.test(specifier)) {
        const target = posix.normalize(posix.join(posix.dirname(path), specifier));
        if (target !== '..' && !target.startsWith('../') && !target.startsWith('/')) {
          const extensions = ['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.tsx'];
          const base = target === '.' ? '' : target;
          const candidates = [...(base ? extensions.map(ext => base + ext) : []),
            ...extensions.map(ext => (base ? base + '/' : '') + 'index' + ext)];
          const found = candidates.filter(candidate => Object.hasOwn(files, candidate));
          if (found.length > 1) throw new Error('TEST_TSX_IMPORT_UNSUPPORTED');
          const source = found[0];
          if (source) {
            if (requireCall && tsx.has(source)) throw new Error('TEST_TSX_IMPORT_UNSUPPORTED');
            const output = tsx.get(source) ?? source;
            const relative = posix.relative(posix.dirname(path), output);
            const rewritten = relative.startsWith('../') ? relative : './' + relative;
            edits.push({ start: literal.getStart(file), end: literal.end, replacement: JSON.stringify(rewritten) });
          }
        }
        return;
      }
      if (!/\.tsx$/iu.test(specifier)) return;
      if (requireCall || !/^\.\.?\//u.test(specifier) || specifier.includes('\\')) throw new Error('TEST_TSX_IMPORT_UNSUPPORTED');
      const target = posix.normalize(posix.join(posix.dirname(path), specifier));
      const output = tsx.get(target);
      if (!output) throw new Error('TEST_TSX_IMPORT_UNSUPPORTED');
      edits.push({ start: literal.getStart(file), end: literal.end, replacement: JSON.stringify(specifier + '.mjs') });
    };
    const visit = (node: import('typescript-compiler').Node): void => {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) {
        inspect(node.moduleSpecifier, false);
      } else if (ts.isCallExpression(node) && node.arguments.length && ts.isStringLiteralLike(node.arguments[0]!) &&
          (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
        inspect(node.arguments[0]!, node.expression.kind !== ts.SyntaxKind.ImportKeyword);
      } else if (ts.isExternalModuleReference(node) && node.expression && ts.isStringLiteralLike(node.expression)) {
        inspect(node.expression, true);
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
    let rewritten = source;
    for (const edit of edits.sort((a, b) => b.start - a.start)) rewritten = rewritten.slice(0, edit.start) + edit.replacement + rewritten.slice(edit.end);
    const output = tsx.get(path);
    if (!output) { prepared[path] = rewritten; continue; }
    // Automatic runtime imports require a package installation. This runner
    // supports only an explicit classic JSX factory in the captured module.
    if (/@jsx(?:Runtime\s+automatic|ImportSource\b)/u.test(rewritten) || !/@jsx\s+[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*/u.test(rewritten)) {
      throw new Error('TEST_TSX_FACTORY_REQUIRED');
    }
    const compiled = ts.transpileModule(rewritten, { fileName: path, reportDiagnostics: true, compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.React, isolatedModules: true
    } });
    if (compiled.diagnostics?.some(d => d.category === ts.DiagnosticCategory.Error)) throw new Error('TEST_TSX_COMPILE_FAILED');
    prepared[output] = compiled.outputText;
  }
  return prepared;
}
