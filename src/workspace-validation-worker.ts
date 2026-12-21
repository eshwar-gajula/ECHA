import { createHash } from 'node:crypto';
import { parentPort, workerData } from 'node:worker_threads';
import { dirname, join, basename, resolve, posix } from 'node:path';
import ts from 'typescript-compiler';
import type { SourceDiagnostic, WorkspaceBuildOutput } from './workspace-validation.js';

// The compiler sees only the captured workspace sources and its own standard libraries.
// No project configuration, plugins, scripts or filesystem paths are executed.
const { files, emit, includeJavaScript = false } = workerData as { files: Record<string, string>; emit: boolean; includeJavaScript?: boolean };
const sources = new Map<string, string>(Object.entries(files).map(([name, text]) => ['/workspace/' + name, text]));
const options: import('typescript-compiler').CompilerOptions = {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler, jsx: ts.JsxEmit.Preserve,
  strict: true, noEmit: !emit, noEmitOnError: true, rootDir: '/workspace', outDir: '/workspace-output', skipLibCheck: true, types: [],
  ...(includeJavaScript ? { allowJs: true, checkJs: true } : {})
};
const libraryDirectory = dirname(ts.getDefaultLibFilePath(options));
const normalize = (path: string) => posix.normalize(path.replaceAll('\\', '/'));
const libraryFile = (path: string) => {
  const name = basename(path);
  return /^lib(?:\.[a-z0-9.-]+)?\.d\.ts$/iu.test(name) && resolve(path) === resolve(libraryDirectory, name) ? join(libraryDirectory, name) : null;
};
const read = (path: string): string | undefined => {
  const source = sources.get(normalize(path));
  if (source !== undefined) return source;
  const lib = libraryFile(path);
  return lib ? ts.sys.readFile(lib) : undefined;
};
const outputs: WorkspaceBuildOutput[] = [];
let outputBytes = 0, outputTruncated = false;
const host: import('typescript-compiler').CompilerHost = {
  getSourceFile: (path, version) => { const text = read(path); return text === undefined ? undefined : ts.createSourceFile(path, text, version, true); },
  getDefaultLibFileName: () => ts.getDefaultLibFilePath(options),
  writeFile: (path, text) => {
    const name = normalize(path);
    const bytes = Buffer.byteLength(text);
    if (!emit || !name.startsWith('/workspace-output/') || outputs.length >= 256 || outputBytes + bytes > 8 * 1024 * 1024) {
      outputTruncated = true;
      return;
    }
    outputBytes += bytes;
    outputs.push({ path: name.slice('/workspace-output/'.length), bytes, sha256: createHash('sha256').update(text).digest('hex') });
  },
  getCurrentDirectory: () => '/workspace',
  getDirectories: () => [],
  directoryExists: path => normalize(path) === '/workspace' || [...sources.keys()].some(key => key.startsWith(normalize(path).replace(/\/$/u, '') + '/')) ||
    resolve(path) === resolve(libraryDirectory),
  fileExists: path => read(path) !== undefined,
  readFile: read,
  getCanonicalFileName: normalize,
  useCaseSensitiveFileNames: () => true,
  getNewLine: () => '\n',
  realpath: normalize
};
const program = ts.createProgram([...sources.keys()], options, host);
const allDiagnostics = ts.getPreEmitDiagnostics(program);
const diagnostics: SourceDiagnostic[] = allDiagnostics.slice(0, 200).map(diagnostic => {
  const file = diagnostic.file;
  const location = file && diagnostic.start !== undefined ? file.getLineAndCharacterOfPosition(diagnostic.start) : null;
  const path = file ? normalize(file.fileName) : '';
  return { path: path.startsWith('/workspace/') ? path.slice('/workspace/'.length) : null,
    line: location ? location.line + 1 : null, column: location ? location.character + 1 : null,
    code: diagnostic.code, message: ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ').replaceAll('/workspace/', '').slice(0, 500),
    severity: diagnostic.category === ts.DiagnosticCategory.Error ? 'error' : diagnostic.category === ts.DiagnosticCategory.Warning ? 'warning' : 'other' };
});
const emitted = emit && !allDiagnostics.some(item => item.category === ts.DiagnosticCategory.Error) ? program.emit() : undefined;
const build = emit ? { success: !!emitted && !emitted.emitSkipped && !outputTruncated && outputs.length > 0,
  outputs, truncated: outputTruncated } : undefined;
parentPort!.postMessage({ diagnostics, truncated: allDiagnostics.length > 200, ...(build ? { build } : {}) });
