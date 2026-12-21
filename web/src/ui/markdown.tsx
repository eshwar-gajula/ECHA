import { Component, isValidElement, lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import ReactMarkdown, { type Components, type Options } from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { canHighlightCode, normalizeHighlightLanguage, renderSyntaxTokens, tokenizeCode, type SyntaxToken } from './syntax-highlighting.js';
import type { GenerativeUIActionHandler, HtmlAppLaunchHandler } from './generative-ui.js';
import { copyTextToClipboard, type TextCopyResult } from '../clipboard.js';
import { codeBlockPreview, isClosedCodeFence } from './code-block-preview.js';
import { markdownChartDocument } from './markdown-chart-source.js';
import { markdownDiagramDocument } from './markdown-diagram-source.js';

const GenerativeUI = lazy(() => import('./generative-ui.js').then(module => ({ default: module.GenerativeUIRenderer })));
const MermaidFlowchart = lazy(() => import('./mermaid-flowchart.js').then(module => ({ default: module.MermaidFlowchart })));

export type MarkdownRendererProps = {
  /** Markdown text from an assistant message or other untrusted source. */
  content: string;
  /** Stable, unique message identifier used to namespace generated heading anchors. */
  idPrefix?: string;
  /** Optional utility classes for the outer message-content container. */
  className?: string;
  /** Keep active partial responses plain; persisted messages highlight by default. */
  highlightCode?: boolean;
  /** Render KaTeX only for complete responses; active streams remain literal text. */
  renderMath?: boolean;
  /** Render bounded flowcharts for complete responses. */
  renderDiagrams?: boolean;
  /** Enable the versioned, allowlisted interactive response format for saved assistant messages. */
  allowGenerativeUI?: boolean;
  /** Handles only fixed, locally allowlisted response actions. */
  onGenerativeAction?: GenerativeUIActionHandler;
  /** Creates a short-lived, isolated URL for explicitly launched generated HTML. */
  onHtmlAppLaunch?: HtmlAppLaunchHandler;
};

class GenerativeUIErrorBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

type SafeLink = { href: string; external: boolean };
type MarkdownNode = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: MarkdownNode[];
};

const safeFootnoteId = /^user-content-fn(?:ref)?-[A-Za-z0-9_.:-]+$/;

function headingIdPrefixFor(idPrefix: string): string {
  // Encode code points instead of interpolating message IDs into HTML IDs. This is
  // reversible and injective, so distinct stable message IDs cannot collide after
  // sanitization (as they could if punctuation were simply replaced).
  const encoded = Array.from(idPrefix, character => character.codePointAt(0)!.toString(16)).join('-');
  return `echa-message-${encoded}-heading-`;
}

function codeBlockIdPrefixFor(idPrefix: string): string {
  const encoded = Array.from(idPrefix, character => character.codePointAt(0)!.toString(16)).join('-');
  return `echa-message-${encoded}-code-`;
}

export type CodeCopyResult = TextCopyResult;
export const CODE_COPY_FAILURE_MESSAGE = 'Could not copy code. Select it and copy manually.';

export const copyCodeToClipboard = copyTextToClipboard;

function codeText(value: ReactNode): string {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(codeText).join('');
  if (isValidElement(value)) {
    return codeText((value.props as { children?: ReactNode }).children);
  }
  return '';
}

function codeLanguage(value: ReactNode): string | undefined {
  if (Array.isArray(value)) {
    for (const item of value) {
      const language = codeLanguage(item);
      if (language) return language;
    }
    return undefined;
  }
  if (!isValidElement(value)) return undefined;
  const props = value.props as { className?: unknown; children?: ReactNode };
  if (typeof props.className === 'string') {
    const language = /(?:^|\s)language-([\w+-]+)/.exec(props.className)?.[1];
    if (language) return language;
  }
  return codeLanguage(props.children);
}

type PositionedMarkdownNode = { position?: { start?: { offset?: number; line?: number } } };

function CodeBlock({ id, code, language, children, highlightCode, allowPreview }: { id: string; code: string; language?: string; children: ReactNode; highlightCode: boolean; allowPreview: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const [copyResult, setCopyResult] = useState<CodeCopyResult | null>(null);
  const [highlightResult, setHighlightResult] = useState<{ code: string; language: string; tokens: SyntaxToken[][] } | null>(null);
  const [highlightFailure, setHighlightFailure] = useState<{ code: string; language: string; reason: string } | null>(null);
  const normalizedLanguage = normalizeHighlightLanguage(language);
  const highlightEligible = canHighlightCode(code, language, highlightCode);
  const preview = useMemo(() => codeBlockPreview(code), [code]);
  const canExpand = allowPreview && preview.collapsible;
  const contentId = `${id}-content`;
  const highlightedTokens = highlightEligible && normalizedLanguage && highlightResult?.code === code && highlightResult.language === normalizedLanguage
    ? highlightResult.tokens : null;
  const matchingHighlightFailure = normalizedLanguage && highlightFailure?.code === code && highlightFailure.language === normalizedLanguage
    ? highlightFailure : null;
  const syntaxStatus = !highlightEligible ? 'plain' : highlightedTokens ? 'highlighted' : matchingHighlightFailure ? 'plain-fallback' : 'loading';
  const copyMessage = copyResult === 'copied' ? 'Code copied to clipboard.'
    : copyResult === 'failed' ? CODE_COPY_FAILURE_MESSAGE : '';

  useEffect(() => {
    let current = true;
    const controller = new AbortController();
    if (highlightEligible && normalizedLanguage) {
      void tokenizeCode(code, language, {
        signal: controller.signal,
        onFailure: reason => {
          if (current) setHighlightFailure({ code, language: normalizedLanguage, reason });
        }
      }).then(tokens => {
        if (current && tokens) setHighlightResult({ code, language: normalizedLanguage, tokens });
      });
    }
    return () => { current = false; controller.abort(); };
  }, [code, highlightEligible, language, normalizedLanguage]);

  async function copyCode() {
    const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard;
    setCopyResult(await copyCodeToClipboard(code, clipboard));
  }

  return (
    <section id={id} role="group" aria-label={language ? `${language} code block` : 'Code block'}
      data-syntax-status={syntaxStatus} data-syntax-failure={matchingHighlightFailure?.reason}
      className="my-4 max-w-full overflow-hidden rounded-md border border-border bg-muted/70 first:mt-0 last:mb-0">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <span className="text-xs font-medium text-muted-foreground">{language || 'Code'}</span>
        <div className="flex flex-wrap items-center gap-2">
          {canExpand && <button type="button" className="text-xs font-medium text-primary underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            aria-expanded={expanded} aria-controls={contentId} onClick={() => setExpanded(value => !value)}>
            {expanded ? 'Show less' : 'Expand code'}
          </button>}
          <button type="button" className="text-xs font-medium text-primary underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            onClick={() => void copyCode()} aria-label={language ? `Copy ${language} code` : 'Copy code'}>
            {copyResult === 'copied' ? 'Copied' : 'Copy code'}
          </button>
        </div>
      </div>
      {canExpand && !expanded && <p className="px-3 pt-2 text-xs text-muted-foreground">Preview · {preview.lines} lines, {preview.characters} characters</p>}
      <pre id={contentId} tabIndex={0} role="region" aria-label={language ? `${language} code content` : 'Code content'}
        className="max-w-full overflow-x-auto p-4 text-[0.875em] leading-6 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring">
        {canExpand && !expanded ? <code className="font-mono">{preview.text}</code> : highlightedTokens
          ? <code className="font-mono">{renderSyntaxTokens(highlightedTokens)}</code>
          : children}
      </pre>
      {copyResult !== null && <p role="status" aria-live="polite"
        className={`px-3 pb-2 text-xs ${copyResult === 'failed' ? 'text-destructive' : 'text-muted-foreground'}`}>
        {copyMessage}
      </p>}
    </section>
  );
}

function headingText(node: MarkdownNode): string {
  if (node.type === 'text') return node.value ?? '';
  return node.children?.map(headingText).join('') ?? '';
}

function headingSlug(value: string): string {
  const slug = value.normalize('NFKD').toLowerCase()
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{Letter}\p{Number}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
  return slug || 'section';
}

/** Add app-prefixed, deterministic anchors without exposing arbitrary DOM IDs. */
function safeHeadingIds(headingIdPrefix: string) {
  return () => (tree: MarkdownNode) => {
      const occurrences = new Map<string, number>();
      const visit = (node: MarkdownNode) => {
        if (node.type === 'element' && /^h[1-6]$/.test(node.tagName ?? '') && !node.properties?.id) {
          const slug = headingSlug(headingText(node));
          const occurrence = (occurrences.get(slug) ?? 0) + 1;
          occurrences.set(slug, occurrence);
          node.properties = { ...node.properties, id: `${headingIdPrefix}${slug}${occurrence === 1 ? '' : `-${occurrence}`}` };
        }
        node.children?.forEach(visit);
      };
      visit(tree);
    };
}

/** Make wide display equations keyboard-scrollable without creating a page landmark. */
function accessibleDisplayMath() {
  return (tree: MarkdownNode) => {
    const visit = (node: MarkdownNode) => {
      const classes = node.properties?.className;
      const classList = Array.isArray(classes) ? classes : typeof classes === 'string' ? classes.split(/\s+/) : [];
      if (node.type === 'element' && node.tagName === 'span' && classList.includes('katex-display')) {
        node.properties = { ...node.properties, role: 'group', 'aria-label': 'Displayed equation', tabIndex: 0 };
      }
      node.children?.forEach(visit);
    };
    visit(tree);
  };
}

function safeLink(raw: string | undefined, headingIdPrefix: string): SafeLink | undefined {
  if (!raw) return undefined;
  const value = raw.trim();
  if (!value || /[\u0000-\u001f\u007f\\]/.test(value)) return undefined;

  if (value.startsWith('#')) {
    const fragment = value.slice(1);
    if (!fragment) return { href: '#', external: false };
    if (/^user-content-[A-Za-z0-9_.:-]+$/.test(fragment)) return { href: value, external: false };
    if (fragment.startsWith('echa-message-')) {
      if (!/^echa-message-[\da-f-]+-heading-[\p{Letter}\p{Number}_-]+$/u.test(fragment)) return undefined;
      return { href: value, external: false };
    }
    let decodedFragment: string;
    try { decodedFragment = decodeURIComponent(fragment); }
    catch { return undefined; }
    return { href: `#${headingIdPrefix}${headingSlug(decodedFragment)}`, external: false };
  }

  const scheme = /^([A-Za-z][A-Za-z\d+.-]*):/.exec(value)?.[1]?.toLowerCase();
  if (scheme === 'http' || scheme === 'https') {
    if (!/^https?:\/\//i.test(value)) return undefined;
    try {
      const url = new URL(value);
      if (url.username || url.password) return undefined;
      return { href: url.href, external: true };
    } catch { return undefined; }
  }

  if (scheme === 'mailto') {
    const address = value.slice(value.indexOf(':') + 1);
    let decodedAddress: string;
    try { decodedAddress = decodeURIComponent(address); }
    catch { return undefined; }
    if (/[\u0000-\u001f\u007f?#]/.test(decodedAddress) || !/^[^\s@<>]+@[^\s@<>]+$/.test(decodedAddress)) return undefined;
    try { return { href: new URL(value).href, external: false }; }
    catch { return undefined; }
  }

  if (scheme || value.startsWith('//')) return undefined;
  try {
    const url = new URL(value, 'https://echa.invalid');
    if (url.origin !== 'https://echa.invalid') return undefined;
    return { href: `${url.pathname}${url.search}${url.hash}`, external: false };
  } catch { return undefined; }
}

function safeUrlTransform(headingIdPrefix: string, url: string, key: string): string | undefined {
  if (key !== 'href') return undefined;
  return safeLink(url, headingIdPrefix)?.href;
}

function createComponents(headingIdPrefix: string, codeBlockIdPrefix: string, highlightCode: boolean, allowGenerativeUI: boolean, renderDiagrams: boolean, markdown: { current: string },
  onGenerativeAction?: GenerativeUIActionHandler, onHtmlAppLaunch?: HtmlAppLaunchHandler): Components {
  return {
  a: props => {
    const { href, title, children } = props;
    const link = safeLink(href, headingIdPrefix);
    if (!link) return <>{children}</>;
    const markdownAttributes = props as unknown as Record<string, unknown>;
    const id = props.id && safeFootnoteId.test(props.id) ? props.id : undefined;
    return (
      <a
        href={link.href}
        title={title}
        id={id}
        aria-label={props['aria-label']}
        aria-describedby={props['aria-describedby']}
        data-footnote-ref={markdownAttributes['data-footnote-ref'] !== undefined ? '' : undefined}
        data-footnote-backref={markdownAttributes['data-footnote-backref'] !== undefined ? '' : undefined}
        target={link.external ? '_blank' : undefined}
        rel="noopener noreferrer"
        className="font-medium text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-primary focus-visible:rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {children}
      </a>
    );
  },
  img: ({ alt }) => (
    <span className="text-sm text-muted-foreground" role="note">
      {alt ? `Image omitted: ${alt}` : 'Image omitted from this local view'}
    </span>
  ),
  p: ({ children }) => <p className="my-3 break-words leading-7 first:mt-0 last:mb-0">{children}</p>,
  h1: ({ id, children }) => <h1 id={id} className="mb-3 mt-6 text-2xl font-semibold leading-tight tracking-tight first:mt-0">{children}</h1>,
  h2: ({ id, children }) => <h2 id={id} className="mb-2 mt-5 text-xl font-semibold leading-tight tracking-tight first:mt-0">{children}</h2>,
  h3: ({ id, children }) => <h3 id={id} className="mb-2 mt-4 text-lg font-semibold leading-snug first:mt-0">{children}</h3>,
  h4: ({ id, children }) => <h4 id={id} className="mb-2 mt-4 text-base font-semibold leading-snug first:mt-0">{children}</h4>,
  h5: ({ id, children }) => <h5 id={id} className="mb-2 mt-3 text-sm font-semibold leading-snug first:mt-0">{children}</h5>,
  h6: ({ id, children }) => <h6 id={id} className="mb-2 mt-3 text-sm font-medium leading-snug text-muted-foreground first:mt-0">{children}</h6>,
  ul: ({ children }) => <ul className="my-3 list-disc space-y-1 pl-6 first:mt-0 last:mb-0">{children}</ul>,
  ol: ({ children }) => <ol className="my-3 list-decimal space-y-1 pl-6 first:mt-0 last:mb-0">{children}</ol>,
  li: ({ id, children }) => <li id={id && safeFootnoteId.test(id) ? id : undefined} className="break-words pl-1 leading-7 marker:text-muted-foreground">{children}</li>,
  blockquote: ({ children }) => <blockquote className="my-4 border-l-2 border-primary/40 pl-4 text-muted-foreground">{children}</blockquote>,
  hr: () => <hr className="my-5 border-border" />,
  pre: ({ children, node }) => {
    const position = (node as unknown as PositionedMarkdownNode | undefined)?.position?.start;
    const sourceOffset = position?.offset;
    const offset = typeof sourceOffset === 'number' && Number.isSafeInteger(sourceOffset) ? sourceOffset : position?.line ?? 0;
    const code = codeText(children);
    const language = codeLanguage(children);
    const id = `${codeBlockIdPrefix}${offset}`;
    const end = (node as unknown as { position?: { end?: { offset?: number } } } | undefined)?.position?.end?.offset;
    const fallback = <CodeBlock id={id} code={code} language={language} highlightCode={highlightCode}
      allowPreview={isClosedCodeFence(markdown.current, sourceOffset, end)}>{children}</CodeBlock>;
    if (allowGenerativeUI && language === 'echa-chart+json' && isClosedCodeFence(markdown.current, sourceOffset, end)) {
      const document = markdownChartDocument(code);
      if (!document) return fallback;
      return <GenerativeUIErrorBoundary key={id} fallback={fallback}>
        <Suspense fallback={fallback}><GenerativeUI source={document} idPrefix={id} /></Suspense>
      </GenerativeUIErrorBoundary>;
    }
    if (allowGenerativeUI && language === 'echa-diagram+json' && isClosedCodeFence(markdown.current, sourceOffset, end)) {
      const document = markdownDiagramDocument(code);
      if (!document) return fallback;
      return <GenerativeUIErrorBoundary key={id} fallback={fallback}>
        <Suspense fallback={fallback}><GenerativeUI source={document} idPrefix={id} /></Suspense>
      </GenerativeUIErrorBoundary>;
    }
    if (renderDiagrams && language?.toLowerCase() === 'mermaid') {
      return <GenerativeUIErrorBoundary key={id} fallback={fallback}>
        <Suspense fallback={fallback}><MermaidFlowchart source={code} fallback={fallback} /></Suspense>
      </GenerativeUIErrorBoundary>;
    }
    if (allowGenerativeUI && language === 'echa-ui+json') {
      return <GenerativeUIErrorBoundary key={id} fallback={fallback}>
        <Suspense fallback={fallback}>
          <GenerativeUI source={code} idPrefix={id} onAction={onGenerativeAction} onHtmlAppLaunch={onHtmlAppLaunch} />
        </Suspense>
      </GenerativeUIErrorBoundary>;
    }
    return fallback;
  },
  code: ({ className, children }) => (
    <code className={className
      ? `${className} font-mono`
      : 'rounded bg-muted px-1.5 py-0.5 font-mono text-[0.875em]'}>
      {children}
    </code>
  ),
  table: ({ children }) => (
    <div role="region" aria-label="Scrollable message table" tabIndex={0} className="my-4 max-w-full overflow-x-auto rounded-md border border-border focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
      <table className="min-w-full border-collapse text-left text-sm">{children}</table>
    </div>
  ),
  th: ({ children }) => <th scope="col" className="border-b border-border bg-muted/70 px-3 py-2 font-semibold">{children}</th>,
  td: ({ children }) => <td className="border-b border-border px-3 py-2 align-top last:border-b-0">{children}</td>,
  input: ({ checked }) => (
    <input
      type="checkbox"
      checked={Boolean(checked)}
      disabled
      aria-label={checked ? 'Completed task' : 'Incomplete task'}
      className="mr-2 size-4 align-[-0.15em] accent-primary"
    />
  )
  };
}

/** Render Markdown without raw HTML or remote resource loading. */
export function MarkdownRenderer({ content, idPrefix, className, highlightCode = true, renderMath = true, renderDiagrams = renderMath, allowGenerativeUI = false,
  onGenerativeAction, onHtmlAppLaunch }: MarkdownRendererProps) {
  const reactId = useId();
  const markdownRef = useRef(content);
  markdownRef.current = content;
  const actionHandlerRef = useRef(onGenerativeAction);
  actionHandlerRef.current = onGenerativeAction;
  const stableActionHandler = useCallback<GenerativeUIActionHandler>(action => actionHandlerRef.current?.(action), []);
  const activeActionHandler = onGenerativeAction ? stableActionHandler : undefined;
  const htmlAppLauncherRef = useRef(onHtmlAppLaunch);
  htmlAppLauncherRef.current = onHtmlAppLaunch;
  const stableHtmlAppLauncher = useCallback<HtmlAppLaunchHandler>((source, signal) => {
    const launch = htmlAppLauncherRef.current;
    return launch ? launch(source, signal) : Promise.reject(new Error('The isolated app service is unavailable.'));
  }, []);
  const activeHtmlAppLauncher = onHtmlAppLaunch ? stableHtmlAppLauncher : undefined;
  const anchorNamespace = idPrefix || reactId;
  const headingIdPrefix = useMemo(() => headingIdPrefixFor(anchorNamespace), [anchorNamespace]);
  const codeBlockIdPrefix = useMemo(() => codeBlockIdPrefixFor(anchorNamespace), [anchorNamespace]);
  const components = useMemo(() => createComponents(headingIdPrefix, codeBlockIdPrefix, highlightCode, allowGenerativeUI, renderDiagrams, markdownRef,
    activeActionHandler, activeHtmlAppLauncher),
  [headingIdPrefix, codeBlockIdPrefix, highlightCode, allowGenerativeUI, renderDiagrams, activeActionHandler, activeHtmlAppLauncher]);
  const remarkPlugins = useMemo(() => renderMath ? [remarkGfm, remarkMath] : [remarkGfm], [renderMath]);
  const rehypePlugins = useMemo<NonNullable<Options['rehypePlugins']>>(() => {
    const plugins: NonNullable<Options['rehypePlugins']> = [];
    if (renderMath) {
      plugins.push([rehypeKatex, { output: 'htmlAndMathml', throwOnError: false, trust: false, maxExpand: 1000, maxSize: 10, strict: 'ignore' }]);
      plugins.push(accessibleDisplayMath);
    }
    plugins.push(safeHeadingIds(headingIdPrefix));
    return plugins;
  }, [headingIdPrefix, renderMath]);
  const urlTransform = useMemo(() => (url: string, key: string) => safeUrlTransform(headingIdPrefix, url, key), [headingIdPrefix]);
  return (
    <div dir="auto" className={`echa-markdown min-w-0 break-words [overflow-wrap:anywhere] ${className ?? ''}`.trim()}>
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins}
        components={components}
        skipHtml
        urlTransform={urlTransform}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
