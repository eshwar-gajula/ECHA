import { Fragment, type CSSProperties, type ReactNode } from 'react';
import type { HighlighterCore, LanguageInput } from 'shiki/core';

/** Keep syntax work bounded so a large pasted block never monopolizes the UI. */
export const MAX_HIGHLIGHT_CODE_CHARACTERS = 50_000;
export const MAX_HIGHLIGHT_CODE_LINES = 2_000;

type SupportedLanguage = 'c' | 'cpp' | 'csharp' | 'css' | 'diff' | 'dockerfile' | 'go' | 'html' | 'java'
  | 'javascript' | 'json' | 'jsonc' | 'jsx' | 'markdown' | 'mdx' | 'powershell' | 'python' | 'rust'
  | 'scss' | 'shellscript' | 'sql' | 'toml' | 'tsx' | 'typescript' | 'xml' | 'yaml';

const languageAliases: Readonly<Record<string, SupportedLanguage>> = Object.freeze({
  bash: 'shellscript',
  c: 'c',
  'c++': 'cpp',
  csharp: 'csharp',
  cs: 'csharp',
  css: 'css',
  diff: 'diff',
  dockerfile: 'dockerfile',
  go: 'go',
  html: 'html',
  java: 'java',
  js: 'javascript',
  javascript: 'javascript',
  jsx: 'jsx',
  json: 'json',
  jsonc: 'jsonc',
  md: 'markdown',
  markdown: 'markdown',
  mdx: 'mdx',
  powershell: 'powershell',
  ps1: 'powershell',
  py: 'python',
  python: 'python',
  rust: 'rust',
  rs: 'rust',
  scss: 'scss',
  shell: 'shellscript',
  sh: 'shellscript',
  sql: 'sql',
  svg: 'xml',
  ts: 'typescript',
  tsx: 'tsx',
  typescript: 'typescript',
  xml: 'xml',
  yaml: 'yaml',
  yml: 'yaml'
});

const codeSurface = '#f3f5f1';

function relativeLuminance(hex: string): number {
  const [red, green, blue] = [1, 3, 5].map(offset => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255)
    .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
}

const codeSurfaceLuminance = relativeLuminance(codeSurface);

const languageLoaders: Readonly<Record<SupportedLanguage, () => Promise<LanguageInput>>> = {
  c: () => import('@shikijs/langs/c'),
  cpp: () => import('@shikijs/langs/cpp'),
  csharp: () => import('@shikijs/langs/csharp'),
  css: () => import('@shikijs/langs/css'),
  diff: () => import('@shikijs/langs/diff'),
  dockerfile: () => import('@shikijs/langs/dockerfile'),
  go: () => import('@shikijs/langs/go'),
  html: () => import('@shikijs/langs/html'),
  java: () => import('@shikijs/langs/java'),
  javascript: () => import('@shikijs/langs/javascript'),
  json: () => import('@shikijs/langs/json'),
  jsonc: () => import('@shikijs/langs/jsonc'),
  jsx: () => import('@shikijs/langs/jsx'),
  markdown: () => import('@shikijs/langs/markdown'),
  mdx: () => import('@shikijs/langs/mdx'),
  powershell: () => import('@shikijs/langs/powershell'),
  python: () => import('@shikijs/langs/python'),
  rust: () => import('@shikijs/langs/rust'),
  scss: () => import('@shikijs/langs/scss'),
  shellscript: () => import('@shikijs/langs/shellscript'),
  sql: () => import('@shikijs/langs/sql'),
  toml: () => import('@shikijs/langs/toml'),
  tsx: () => import('@shikijs/langs/tsx'),
  typescript: () => import('@shikijs/langs/typescript'),
  xml: () => import('@shikijs/langs/xml'),
  yaml: () => import('@shikijs/langs/yaml')
};

let highlighterPromise: Promise<HighlighterCore> | undefined;
const languageLoadPromises = new Map<SupportedLanguage, Promise<void>>();

async function getHighlighter(language: SupportedLanguage): Promise<HighlighterCore> {
  if (!highlighterPromise) {
    highlighterPromise = Promise.all([
      import('shiki/core'),
      import('shiki/engine/javascript'),
      import('@shikijs/themes/github-light'),
      languageLoaders[language]()
    ]).then(async ([core, regexEngine, theme, lang]) => core.createHighlighterCore({
      themes: [theme],
      langs: [lang],
      engine: regexEngine.createJavaScriptRegexEngine()
    })).catch(error => {
      highlighterPromise = undefined;
      throw error;
    });
  }

  const highlighter = await highlighterPromise;
  if (!highlighter.getLoadedLanguages().includes(language)) {
    let load = languageLoadPromises.get(language);
    if (!load) {
      load = languageLoaders[language]().then(input => highlighter.loadLanguage(input)).catch(error => {
        languageLoadPromises.delete(language);
        throw error;
      });
      languageLoadPromises.set(language, load);
    }
    await load;
  }
  return highlighter;
}

export type SyntaxToken = {
  content: string;
  color?: string;
};

/** Normalize aliases and reject unknown language labels before they reach Shiki. */
export function normalizeHighlightLanguage(language: string | undefined): SupportedLanguage | undefined {
  if (!language) return undefined;
  return languageAliases[language.trim().toLowerCase()];
}

function isWithinLineLimit(code: string): boolean {
  let lines = 1;
  for (const character of code) {
    if (character === '\n' && ++lines > MAX_HIGHLIGHT_CODE_LINES) return false;
  }
  return true;
}

export function canHighlightCode(code: string, language: string | undefined, enabled = true): boolean {
  return enabled
    && Boolean(normalizeHighlightLanguage(language))
    && code.length > 0
    && code.length <= MAX_HIGHLIGHT_CODE_CHARACTERS
    && isWithinLineLimit(code);
}

/**
 * Load Shiki only after a saved, supported code block mounts. The cached
 * highlighter loads only the requested grammar; null preserves the original
 * plain-text ReactMarkdown children when highlighting is disabled or fails.
 */
export async function tokenizeCode(code: string, language: string | undefined, options: {
  signal?: AbortSignal;
  onFailure?: (reason: string) => void;
} = {}): Promise<SyntaxToken[][] | null> {
  const lang = normalizeHighlightLanguage(language);
  if (!canHighlightCode(code, language) || !lang || options.signal?.aborted) return null;

  try {
    const highlighter = await getHighlighter(lang);
    if (options.signal?.aborted) return null;
    const result = highlighter.codeToTokens(code, { lang, theme: 'github-light' });
    return result.tokens.map(line => line.map(token => ({ content: token.content, color: token.color })));
  } catch (error) {
    // A failed lazy grammar chunk must never break chat rendering.
    options.onFailure?.(error instanceof Error ? error.name : 'UnknownError');
    return null;
  }
}

function safeTokenStyle(token: SyntaxToken): CSSProperties | undefined {
  if (!token.color || !/^#[\da-f]{6}$/i.test(token.color)) return undefined;
  const luminance = relativeLuminance(token.color);
  const contrast = (Math.max(codeSurfaceLuminance, luminance) + 0.05) / (Math.min(codeSurfaceLuminance, luminance) + 0.05);
  // The renderer uses a light muted code surface. Inherit the accessible base
  // foreground whenever a theme token would fall below WCAG AA text contrast.
  return contrast >= 4.5 ? { color: token.color } : undefined;
}

/** Render Shiki's token data as text nodes; never parse or inject generated HTML. */
export function renderSyntaxTokens(tokens: SyntaxToken[][]): ReactNode {
  return tokens.map((line, lineIndex) => (
    <Fragment key={`line-${lineIndex}`}>
      {line.map((token, tokenIndex) => (
        <span key={`token-${lineIndex}-${tokenIndex}`} data-syntax-token="" style={safeTokenStyle(token)}>{token.content}</span>
      ))}
      {lineIndex < tokens.length - 1 ? '\n' : null}
    </Fragment>
  ));
}
