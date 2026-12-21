import { posix } from 'node:path';
import ts from 'typescript-compiler';
import { isSecurityReviewPath } from './secure-code-review.js';

export type ModuleReviewFinding = {
  path: string;
  line: number;
  rule: 'local-missing-export' | 'unresolved-relative-module' | 'type-only-import-required' | 'type-only-value-use' | 'syntax-error' | 'local-type-mismatch' | 'incomplete-return-path' | 'unreachable-code' | 'switch-fallthrough' | 'nullable-access';
  severity: 'review' | 'high';
};

/** Check module contracts using only the captured sources. No workspace configuration or code is loaded. */
export function reviewWorkspaceModuleLinks(files: Record<string, string>, limit = 100): ModuleReviewFinding[] {
  if (!Number.isInteger(limit) || limit < 0 || limit > 100) throw new Error('INVALID_REVIEW_LIMIT');
  // JavaScript participates in syntax review too. TypeScript sources also
  // participate in the bounded local contract checks below.
  const entries = Object.entries(files).filter(([path]) => isSecurityReviewPath(path));
  // The union of the compiler and test snapshots can contain 256 files and
  // 8 MiB when their non-TypeScript entries differ.
  if (entries.length > 256 || entries.some(([, source]) => Buffer.byteLength(source) > 65_536 || source.includes('\0')) ||
      entries.reduce((total, [, source]) => total + Buffer.byteLength(source), 0) > 8 * 1024 * 1024) throw new Error('INVALID_REVIEW_SOURCE');
  if (!limit || !entries.length) return [];
  const normalize = (path: string) => posix.normalize(path.replaceAll('\\', '/'));
  const sources = new Map(entries.map(([path, source]) => ['/workspace/' + normalize(path), source]));
  const options: import('typescript-compiler').CompilerOptions = {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, jsx: ts.JsxEmit.Preserve, allowJs: true, checkJs: false, noLib: true, types: [],
    verbatimModuleSyntax: true, isolatedModules: true, strict: true, noImplicitReturns: true,
    allowUnreachableCode: false, noFallthroughCasesInSwitch: true, noEmit: true
  };
  const host: import('typescript-compiler').CompilerHost = {
    getSourceFile: (path, version) => {
      const source = sources.get(normalize(path));
      return source === undefined ? undefined : ts.createSourceFile(normalize(path), source, version, true);
    },
    getDefaultLibFileName: () => '/unavailable-lib.d.ts',
    writeFile: () => {}, getCurrentDirectory: () => '/workspace', getDirectories: () => [],
    directoryExists: path => normalize(path) === '/workspace' || [...sources.keys()].some(key => key.startsWith(normalize(path).replace(/\/$/u, '') + '/')),
    fileExists: path => sources.has(normalize(path)), readFile: path => sources.get(normalize(path)),
    getCanonicalFileName: normalize, useCaseSensitiveFileNames: () => true, getNewLine: () => '\n', realpath: normalize
  };
  const program = ts.createProgram([...sources.keys()], options, host);
  const checker = program.getTypeChecker();
  const findings: ModuleReviewFinding[] = [];
  const localModule = (declaration: import('typescript-compiler').Node): boolean => {
    let current: import('typescript-compiler').Node | undefined = declaration;
    while (current && !ts.isSourceFile(current)) {
      if ((ts.isImportDeclaration(current) || ts.isExportDeclaration(current)) && current.moduleSpecifier) {
        const symbol = checker.getSymbolAtLocation(current.moduleSpecifier);
        return !!symbol?.declarations?.some(item => ts.isSourceFile(item) && sources.has(normalize(item.fileName)));
      }
      current = current.parent;
    }
    return false;
  };
  const nodeAt = (file: import('typescript-compiler').SourceFile, position: number): import('typescript-compiler').Node => {
    let result: import('typescript-compiler').Node = file;
    const visit = (node: import('typescript-compiler').Node): void => {
      if (node.getFullStart() <= position && position < node.getEnd()) { result = node; ts.forEachChild(node, visit); }
    };
    visit(file);
    return result;
  };
  for (const file of program.getSourceFiles()) {
    if (!sources.has(normalize(file.fileName))) continue;
    const path = normalize(file.fileName).slice('/workspace/'.length);
    const add = (position: number, rule: ModuleReviewFinding['rule']) => {
      const line = file.getLineAndCharacterOfPosition(position).line + 1;
      if (!findings.some(finding => finding.path === path && finding.line === line && finding.rule === rule)) {
        // A parse error prevents trustworthy verification and cannot be
        // dismissed through a review rationale. Other diagnostics remain
        // reviewable because the bounded compiler omits project configuration.
        findings.push({ path, line, rule, severity: rule === 'syntax-error' ? 'high' : 'review' });
      }
    };
    // Parse errors can prevent semantic checks from running correctly. Report them
    // independently using source locations, without exposing compiler messages.
    for (const diagnostic of program.getSyntacticDiagnostics(file)) {
      if (findings.length >= limit) return findings;
      if (diagnostic.start !== undefined) add(diagnostic.start, 'syntax-error');
    }
    const inspectModuleSpecifier = (literal: import('typescript-compiler').StringLiteralLike): void => {
      const specifier = literal.text;
      if (!/^\.\.?(?:\/|$)/u.test(specifier) || /[\\?#]/u.test(specifier)) return;
      const explicit = /\.(?:js|mjs|cjs|ts|tsx|mts|cts)$/iu.test(specifier);
      const target = posix.normalize(posix.join(posix.dirname(path), literal.text));
      if (target === '..' || target.startsWith('../') || target.startsWith('/')) return;
      if (explicit) {
        if (isSecurityReviewPath(target) && !ts.resolveModuleName(specifier, file.fileName, options, host).resolvedModule) {
          add(literal.getStart(file), 'unresolved-relative-module');
        }
        return;
      }
      // Treat only extensionless source paths as modules. Asset imports and
      // query suffixes have project-specific loader semantics. Match the same
      // captured candidates as the isolated test preparer, including indexes
      // and Node ESM/CJS extensions that Bundler resolution may omit.
      if (target !== '.' && posix.extname(target)) return;
      const base = target === '.' ? '' : target;
      const extensions = ['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.tsx'];
      const candidates = [...(base ? extensions.map(ext => base + ext) : []),
        ...extensions.map(ext => (base ? base + '/' : '') + 'index' + ext)];
      // Never reveal or report a reference to an excluded private directory.
      if (!candidates.some(isSecurityReviewPath)) return;
      if (!candidates.some(candidate => sources.has('/workspace/' + candidate)) &&
          !ts.resolveModuleName(specifier, file.fileName, options, host).resolvedModule) {
        add(literal.getStart(file), 'unresolved-relative-module');
      }
    };
    // JavaScript has no semantic diagnostics in this review. Check its static
    // imports and re-exports explicitly, along with dynamic imports and Node
    // require calls in both languages, using the captured-only compiler host.
    const inspectRuntimeImports = (node: import('typescript-compiler').Node): void => {
      if (findings.length >= limit) return;
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) {
        // TypeScript already reports explicit source extensions below.
        if (/\.(?:js|jsx|mjs|cjs)$/iu.test(path) || !/\.(?:js|mjs|cjs|ts|tsx|mts|cts)$/iu.test(node.moduleSpecifier.text)) {
          inspectModuleSpecifier(node.moduleSpecifier);
        }
      }
      if (ts.isCallExpression(node) && node.arguments.length === 1 && ts.isStringLiteralLike(node.arguments[0]!)) {
        const expression = node.expression;
        const requireCall = ts.isIdentifier(expression) && expression.text === 'require';
        // A locally declared function named require is not the Node loader.
        const shadowed = requireCall && checker.getSymbolAtLocation(expression)?.declarations?.some(
          declaration => sources.has(normalize(declaration.getSourceFile().fileName)));
        if ((expression.kind === ts.SyntaxKind.ImportKeyword || (requireCall && !shadowed))) {
          inspectModuleSpecifier(node.arguments[0] as import('typescript-compiler').StringLiteralLike);
        }
      }
      ts.forEachChild(node, inspectRuntimeImports);
    };
    inspectRuntimeImports(file);
    // JavaScript projects can use different type-checking configurations.
    // Check their syntax without claiming a project-specific type analysis.
    if (/\.(?:js|jsx|mjs|cjs)$/iu.test(path)) continue;
    for (const diagnostic of program.getSemanticDiagnostics(file)) {
      if (findings.length >= limit) return findings;
      if (diagnostic.start === undefined) continue;
      if ([2355, 2366, 7030].includes(diagnostic.code)) {
        add(diagnostic.start, 'incomplete-return-path');
        continue;
      }
      if (diagnostic.code === 7027 || diagnostic.code === 7029) {
        add(diagnostic.start, diagnostic.code === 7027 ? 'unreachable-code' : 'switch-fallthrough');
        continue;
      }
      if ([2531, 2532, 2533, 2721, 2722, 18047, 18048, 18049].includes(diagnostic.code)) {
        add(diagnostic.start, 'nullable-access');
        continue;
      }
      // A missing explicit source module may be generated or excluded from the
      // snapshot. Surface it for review without claiming the file is absent on disk.
      if (diagnostic.code === 2307) {
        const node = nodeAt(file, diagnostic.start);
        const parent = node.parent;
        if (ts.isStringLiteral(node) && parent && (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)) &&
            /^(?:\.\.?\/).+\.(?:js|mjs|cjs|ts|tsx|mts|cts)$/iu.test(node.text)) {
          const target = posix.normalize(posix.join(posix.dirname(path), node.text));
          if (!target.startsWith('../') && isSecurityReviewPath(target)) add(diagnostic.start, 'unresolved-relative-module');
        }
        continue;
      }
      // These diagnostics concern expressions in the captured source. External
      // declarations and project compiler settings are unavailable in this review.
      // 2367 identifies comparisons between statically disjoint types, including
      // unreachable state checks after narrowing. Keep the compiler's location
      // and omit its message, which can contain source literals.
      // Missing properties and invalid calls can break execution. Require a
      // captured declaration for the receiver or callable so missing external
      // library declarations in this bounded host do not create false findings.
      if ([2339, 2349, 2351, 2554, 2555, 2556, 2575, 2769, 7009].includes(diagnostic.code)) {
        let node: import('typescript-compiler').Node | undefined = nodeAt(file, diagnostic.start);
        while (node && !ts.isSourceFile(node) && !ts.isPropertyAccessExpression(node) &&
            !ts.isCallExpression(node) && !ts.isNewExpression(node)) node = node.parent;
        if (node && (ts.isPropertyAccessExpression(node) || ts.isCallExpression(node) || ts.isNewExpression(node))) {
          const expression = node.expression;
          const symbol = checker.getSymbolAtLocation(expression);
          const type = checker.getTypeAtLocation(expression);
          const declaredHere = (declaration: import('typescript-compiler').Declaration) => sources.has(normalize(declaration.getSourceFile().fileName));
          const localType = type.symbol?.declarations?.some(declaredHere) ||
            (type.aliasSymbol?.declarations?.some(declaredHere) ?? false) ||
            checker.getPropertiesOfType(type).some(property => property.declarations?.some(declaredHere));
          const localCallable = checker.getSignaturesOfType(type, ts.SignatureKind.Call).some(signature => !!signature.declaration && declaredHere(signature.declaration));
          if (ts.isPropertyAccessExpression(node) ? localType : symbol?.declarations?.some(declaredHere) || localCallable) {
            add(diagnostic.start, 'local-type-mismatch');
          }
        }
        continue;
      }
      if ([2322, 2345, 2367].includes(diagnostic.code)) {
        add(diagnostic.start, 'local-type-mismatch');
        continue;
      }
      // Temporal dead zones and reads before assignment can fail at runtime.
      // Report only when the compiler resolves the binding to captured source.
      if ([2448, 2450, 2454].includes(diagnostic.code)) {
        const node = nodeAt(file, diagnostic.start);
        const symbol = checker.getSymbolAtLocation(node);
        if (symbol?.declarations?.some(declaration => sources.has(normalize(declaration.getSourceFile().fileName)))) {
          add(diagnostic.start, 'local-type-mismatch');
        }
        continue;
      }
      const rule: ModuleReviewFinding['rule'] | undefined = [2305, 2724, 2614, 1192].includes(diagnostic.code) ? 'local-missing-export'
        : [1484, 1205].includes(diagnostic.code) ? 'type-only-import-required'
        : [1361, 1362].includes(diagnostic.code) ? 'type-only-value-use' : undefined;
      if (!rule) continue;
      const node = nodeAt(file, diagnostic.start);
      let isLocal = localModule(node);
      if (!isLocal && rule === 'type-only-value-use') {
        const symbol = checker.getSymbolAtLocation(node);
        isLocal = !!symbol?.declarations?.some(localModule);
      }
      if (!isLocal) continue;
      add(diagnostic.start, rule);
    }
  }
  return findings;
}
