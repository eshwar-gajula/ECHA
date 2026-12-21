import { useEffect, useRef, useState } from 'react';
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api.js';
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker.js?worker';
import CssWorker from 'monaco-editor/esm/vs/language/css/css.worker.js?worker';
import HtmlWorker from 'monaco-editor/esm/vs/language/html/html.worker.js?worker';
import JsonWorker from 'monaco-editor/esm/vs/language/json/json.worker.js?worker';
import TsWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker.js?worker';

type MonacoWorkerEnvironment = { getWorker: (_moduleId: string, label: string) => Worker };
const workerEnvironment: MonacoWorkerEnvironment = {
  getWorker(_moduleId, label) {
    if (label === 'json') return new JsonWorker({ name: 'json' });
    if (label === 'css' || label === 'scss' || label === 'less') return new CssWorker({ name: label });
    if (label === 'html' || label === 'handlebars' || label === 'razor') return new HtmlWorker({ name: label });
    if (label === 'typescript' || label === 'javascript') return new TsWorker({ name: label });
    return new EditorWorker({ name: 'editor' });
  }
};

(globalThis as typeof globalThis & { MonacoEnvironment?: MonacoWorkerEnvironment }).MonacoEnvironment = workerEnvironment;

export function languageForWorkspaceFile(path: string): string {
  const extension = path.split('.').at(-1)?.toLowerCase() ?? '';
  const languages: Record<string, string> = {
    c: 'cpp', cc: 'cpp', cpp: 'cpp', css: 'css', csv: 'plaintext', go: 'go', graphql: 'graphql', h: 'cpp', hpp: 'cpp',
    html: 'html', ini: 'ini', java: 'java', js: 'javascript', jsx: 'javascript', json: 'json', jsonc: 'json',
    md: 'markdown', mdx: 'markdown', mjs: 'javascript', mts: 'typescript', py: 'python', ps1: 'powershell', rs: 'rust',
    scss: 'scss', sh: 'shell', sql: 'sql', toml: 'ini', ts: 'typescript', tsx: 'typescript', txt: 'plaintext',
    xml: 'xml', yaml: 'yaml', yml: 'yaml'
  };
  const basename = path.split('/').at(-1)?.toLowerCase() ?? '';
  if (basename === 'dockerfile' || basename.startsWith('dockerfile.')) return 'dockerfile';
  if (basename === 'makefile' || basename === 'gnumakefile') return 'makefile';
  return languages[extension] ?? 'plaintext';
}

const languageLoaders: Record<string, () => Promise<unknown>> = {
  abap: () => import('monaco-editor/esm/vs/basic-languages/abap/abap.contribution.js'),
  bat: () => import('monaco-editor/esm/vs/basic-languages/bat/bat.contribution.js'),
  c: () => import('monaco-editor/esm/vs/basic-languages/cpp/cpp.contribution.js'),
  cpp: () => import('monaco-editor/esm/vs/basic-languages/cpp/cpp.contribution.js'),
  csharp: () => import('monaco-editor/esm/vs/basic-languages/csharp/csharp.contribution.js'),
  css: () => Promise.all([import('monaco-editor/esm/vs/basic-languages/css/css.contribution.js'), import('monaco-editor/esm/vs/language/css/monaco.contribution.js')]),
  dockerfile: () => import('monaco-editor/esm/vs/basic-languages/dockerfile/dockerfile.contribution.js'),
  go: () => import('monaco-editor/esm/vs/basic-languages/go/go.contribution.js'),
  graphql: () => import('monaco-editor/esm/vs/basic-languages/graphql/graphql.contribution.js'),
  html: () => Promise.all([import('monaco-editor/esm/vs/basic-languages/html/html.contribution.js'), import('monaco-editor/esm/vs/language/html/monaco.contribution.js')]),
  ini: () => import('monaco-editor/esm/vs/basic-languages/ini/ini.contribution.js'),
  java: () => import('monaco-editor/esm/vs/basic-languages/java/java.contribution.js'),
  javascript: () => Promise.all([import('monaco-editor/esm/vs/basic-languages/javascript/javascript.contribution.js'), import('monaco-editor/esm/vs/language/typescript/monaco.contribution.js')]),
  json: () => import('monaco-editor/esm/vs/language/json/monaco.contribution.js'),
  markdown: () => import('monaco-editor/esm/vs/basic-languages/markdown/markdown.contribution.js'),
  powershell: () => import('monaco-editor/esm/vs/basic-languages/powershell/powershell.contribution.js'),
  python: () => import('monaco-editor/esm/vs/basic-languages/python/python.contribution.js'),
  rust: () => import('monaco-editor/esm/vs/basic-languages/rust/rust.contribution.js'),
  scss: () => import('monaco-editor/esm/vs/language/css/monaco.contribution.js'),
  shell: () => import('monaco-editor/esm/vs/basic-languages/shell/shell.contribution.js'),
  sql: () => import('monaco-editor/esm/vs/basic-languages/sql/sql.contribution.js'),
  typescript: () => Promise.all([import('monaco-editor/esm/vs/basic-languages/typescript/typescript.contribution.js'), import('monaco-editor/esm/vs/language/typescript/monaco.contribution.js')]),
  xml: () => import('monaco-editor/esm/vs/basic-languages/xml/xml.contribution.js'),
  yaml: () => import('monaco-editor/esm/vs/basic-languages/yaml/yaml.contribution.js')
};

const loadedLanguageSupport = new Map<string, Promise<unknown>>();

function loadLanguageSupport(language: string): Promise<unknown> {
  const loader = languageLoaders[language];
  if (!loader) return Promise.resolve();
  const current = loadedLanguageSupport.get(language);
  if (current) return current;
  const loading = loader();
  loadedLanguageSupport.set(language, loading);
  return loading;
}

export function MonacoEditorView({ path, value, onChange, readOnly = false, revealLocation }: {
  path: string;
  value: string;
  onChange: (value: string) => void;
  readOnly?: boolean;
  revealLocation?: { line: number; column: number; request: number } | null;
}) {
  const host = useRef<HTMLDivElement | null>(null);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const onChangeRef = useRef(onChange);
  const revealRef = useRef(revealLocation);
  useEffect(() => { revealRef.current = revealLocation; }, [revealLocation]);
  const [diagnostics, setDiagnostics] = useState<Array<{ line: number; column: number; code: string; message: string; severity: 'error' | 'warning' }>>([]);
  const [cursor, setCursor] = useState<{ line: number; column: number } | null>(null);

  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);

  useEffect(() => {
    if (!host.current) return;
    let disposed = false;
    let instance: monaco.editor.IStandaloneCodeEditor | null = null;
    let modelListener: monaco.IDisposable | null = null;
    let markerListener: monaco.IDisposable | null = null;
    let cursorListener: monaco.IDisposable | null = null;

    void loadLanguageSupport(languageForWorkspaceFile(path)).catch(() => undefined).then(() => {
      if (disposed || !host.current) return;
      instance = monaco.editor.create(host.current, {
      value,
      language: languageForWorkspaceFile(path),
      theme: 'vs',
      ariaLabel: 'Code editor for ' + path,
      accessibilitySupport: 'on',
      automaticLayout: true,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      wordWrap: 'on',
      fontSize: 13,
      lineNumbersMinChars: 3,
      readOnly,
      tabIndex: 0,
      renderWhitespace: 'selection',
      unicodeHighlight: { ambiguousCharacters: true, invisibleCharacters: true },
      suggest: { showWords: false }
    });
      editor.current = instance;
      const initialPosition = instance.getPosition();
      if (initialPosition) setCursor({ line: initialPosition.lineNumber, column: initialPosition.column });
      cursorListener = instance.onDidChangeCursorPosition(event => setCursor({ line: event.position.lineNumber, column: event.position.column }));
      // Monaco's standalone ESM entry uses an EditContext textarea in some browsers;
      // apply the name directly as well as through its editor option so that every
      // supported input strategy keeps the exact file-specific accessible label.
      const editorLabel = `Code editor for ${path}`;
      instance.getContainerDomNode().querySelector('textarea')?.setAttribute('aria-label', editorLabel);
      modelListener = instance.onDidChangeModelContent(() => onChangeRef.current(instance!.getValue()));
      const model = instance.getModel();
      const updateDiagnostics = () => {
        if (disposed || !model) return;
        const markers = monaco.editor.getModelMarkers({ resource: model.uri });
        setDiagnostics(markers.filter(marker => marker.severity === monaco.MarkerSeverity.Error || marker.severity === monaco.MarkerSeverity.Warning)
          .slice(0, 100).map(marker => ({ line: marker.startLineNumber, column: marker.startColumn,
            code: String(typeof marker.code === 'object' ? marker.code.value : marker.code ?? ''), message: marker.message.slice(0, 500),
            severity: marker.severity === monaco.MarkerSeverity.Error ? 'error' as const : 'warning' as const })));
      };
      markerListener = monaco.editor.onDidChangeMarkers(resources => {
        if (model && resources.some(uri => uri.toString() === model.uri.toString())) updateDiagnostics();
      });
      updateDiagnostics();
      const location = revealRef.current;
      if (location) {
        const position = model?.validatePosition({ lineNumber: location.line, column: location.column });
        if (position) { instance.setPosition(position); instance.revealPositionInCenter(position); instance.focus(); }
      }
    });
    return () => {
      disposed = true;
      modelListener?.dispose();
      markerListener?.dispose();
      cursorListener?.dispose();
      const model = instance?.getModel();
      instance?.dispose();
      model?.dispose();
      editor.current = null;
      setDiagnostics([]);
    };
    // The file identity defines this editor instance. Value updates are synchronized separately.
  }, [path]);

  useEffect(() => {
    const instance = editor.current;
    if (instance && instance.getValue() !== value) instance.setValue(value);
  }, [value]);

  useEffect(() => { editor.current?.updateOptions({ readOnly }); }, [readOnly]);
  useEffect(() => {
    if (!revealLocation || !editor.current) return;
    const instance = editor.current;
    const model = instance.getModel();
    if (!model) return;
    const position = model.validatePosition({ lineNumber: revealLocation.line, column: revealLocation.column });
    instance.setPosition(position);
    instance.revealPositionInCenter(position);
    instance.focus();
  }, [revealLocation]);

  return <div className="developer-edit-view">
    <div className="monaco-editor-host" ref={host} role="group" aria-label={`Code editor for ${path}`} data-file-path={path} />
    {cursor && <p className="developer-diff-status" aria-label="Editor cursor position">Line {cursor.line}, column {cursor.column}</p>}
    <details className="developer-diagnostics" open={diagnostics.length > 0 || undefined}>
      <summary>Source diagnostics · {diagnostics.length}{diagnostics.length === 100 ? '+' : ''}</summary>
      {diagnostics.length ? <ul aria-label="Source diagnostics">{diagnostics.map((item, index) => <li key={`${item.line}:${item.column}:${index}`}>
        <button type="button" onClick={() => { editor.current?.setPosition({ lineNumber: item.line, column: item.column });
          editor.current?.revealLineInCenter(item.line); editor.current?.focus(); }}>
          <strong>{item.severity} {item.code} · {item.line}:{item.column}</strong><span>{item.message}</span>
        </button></li>)}</ul> : <p>No reported errors or warnings for this editor model.</p>}
      <p>Editor diagnostics use the local language service. Project build results may differ.</p>
    </details>
  </div>;
}

/** A read-only comparison of the exact draft base and its current content. */
export function MonacoDiffView({ path, original, modified }: { path: string; original: string; modified: string }) {
  const host = useRef<HTMLDivElement | null>(null);
  const editor = useRef<monaco.editor.IStandaloneDiffEditor | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!host.current) return;
    let disposed = false;
    let instance: monaco.editor.IStandaloneDiffEditor | undefined;
    let originalModel: monaco.editor.ITextModel | undefined;
    let modifiedModel: monaco.editor.ITextModel | undefined;
    let diffListener: monaco.IDisposable | undefined;
    let calculated = false;
    setReady(false);
    void loadLanguageSupport(languageForWorkspaceFile(path)).catch(() => undefined).then(() => {
      if (disposed || !host.current) return;
      const language = languageForWorkspaceFile(path);
      originalModel = monaco.editor.createModel(original, language);
      modifiedModel = monaco.editor.createModel(modified, language);
      instance = monaco.editor.createDiffEditor(host.current, {
        theme: 'vs', readOnly: true, originalEditable: false, automaticLayout: true,
        accessibilitySupport: 'on', ariaLabel: `Change comparison for ${path}`,
        renderSideBySide: true, useInlineViewWhenSpaceIsLimited: true,
        minimap: { enabled: false }, scrollBeyondLastLine: false, wordWrap: 'on', fontSize: 13
      });
      diffListener = instance.onDidUpdateDiff(() => {
        calculated = true;
        if (!disposed) setReady(true);
      });
      instance.setModel({ original: originalModel, modified: modifiedModel });
      editor.current = instance;
      instance.getContainerDomNode().querySelectorAll('textarea').forEach((area, index) =>
        area.setAttribute('aria-label', `${index === 0 ? 'Original' : 'Modified'} file ${path}`));
    });
    return () => {
      disposed = true;
      editor.current = null;
      const release = () => {
        diffListener?.dispose();
        instance?.dispose();
        originalModel?.dispose();
        modifiedModel?.dispose();
      };
      if (!instance || calculated) release();
      else {
        // Monaco may still be synchronizing these models with its worker. Keep
        // them alive until the calculation settles, even if the view closes.
        let timeout: ReturnType<typeof setTimeout>;
        diffListener?.dispose();
        diffListener = instance.onDidUpdateDiff(() => { clearTimeout(timeout); release(); });
        timeout = setTimeout(release, 10_000);
      }
    };
    // Each file owns its models. Content changes are synchronized below.
  }, [path]);

  useEffect(() => {
    const models = editor.current?.getModel();
    if (models?.original.getValue() !== original) models?.original.setValue(original);
    if (models?.modified.getValue() !== modified) models?.modified.setValue(modified);
  }, [original, modified]);

  return <div className="developer-diff-view">
    <p className="developer-diff-status" role="status">{ready ? 'Comparison ready' : 'Calculating comparison…'}</p>
    <div className="monaco-editor-host" ref={host} role="group" aria-label={`Change comparison for ${path}`} data-file-path={path} />
  </div>;
}
