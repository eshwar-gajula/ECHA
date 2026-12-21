import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CODE_COPY_FAILURE_MESSAGE, copyCodeToClipboard, MarkdownRenderer } from '../src/ui/markdown.js';
import { canHighlightCode, MAX_HIGHLIGHT_CODE_CHARACTERS, MAX_HIGHLIGHT_CODE_LINES, normalizeHighlightLanguage, renderSyntaxTokens, tokenizeCode } from '../src/ui/syntax-highlighting.js';

function headingPrefix(idPrefix: string): string {
  const encoded = Array.from(idPrefix, character => character.codePointAt(0)!.toString(16)).join('-');
  return `echa-message-${encoded}-heading-`;
}

function render(content: string, idPrefix = 'test-message'): string {
  return renderToStaticMarkup(createElement(MarkdownRenderer, { content, idPrefix }));
}

test('renders GFM tables and non-interactive accessible task lists', () => {
  const html = render([
    '| Capability | State |',
    '| --- | --- |',
    '| Memory | Ready |',
    '',
    '- [x] Store a verified note',
    '- [ ] Reopen it after restart'
  ].join('\n'));

  assert.match(html, /<table/);
  assert.match(html, /<th[^>]*>Capability<\/th>/);
  assert.match(html, /<td[^>]*>Memory<\/td>/);
  assert.match(html, /<input[^>]*type="checkbox"[^>]*checked/);
  assert.match(html, /<input[^>]*type="checkbox"[^>]*disabled/);
  assert.match(html, /aria-label="Completed task"/);
  assert.match(html, /aria-label="Incomplete task"/);
  assert.match(html, /role="region"[^>]*aria-label="Scrollable message table"/);
});

test('keeps external links safe and removes unsafe protocols and remote image requests', () => {
  const html = render([
    '[HTTPS](https://example.com/docs)',
    '[HTTP](http://example.org)',
    '[Email](mailto:support@example.com)',
    '[Unsafe email header](mailto:help%0d%0aBcc:attacker@example.com)',
    '[Local artifact](/artifacts/run-1)',
    '[Section](#details)',
    '[JavaScript](javascript:alert%281%29)',
    '[Data](data:text/html,unsafe)',
    '[File](file:///private/report.pdf)',
    '[Credential URL](https://user:pass@example.com)',
    '[Protocol relative](//tracker.example/pixel)',
    '',
    '![tracking pixel](https://tracker.example/pixel.png)'
  ].join('\n\n'));

  assert.match(html, /href="https:\/\/example\.com\/docs"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/);
  assert.match(html, /href="http:\/\/example\.org\/"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/);
  assert.match(html, /href="mailto:support@example\.com"[^>]*rel="noopener noreferrer"/);
  assert.match(html, /href="\/artifacts\/run-1"[^>]*rel="noopener noreferrer"/);
  assert.ok(html.includes(`href="#${headingPrefix('test-message')}details"`));
  assert.doesNotMatch(html, /href="(?:javascript|data|file|ftp|mailto):help%0d/i);
  assert.doesNotMatch(html, /href="https:\/\/user:pass@/i);
  assert.doesNotMatch(html, /href="\/\//);
  assert.doesNotMatch(html, /<img\b|tracker\.example\/pixel\.png/i);
  assert.match(html, /Image omitted: tracking pixel/);
});

test('generates stable safe heading anchors and preserves GFM citation navigation', () => {
  const prefix = headingPrefix('message-a');
  const html = render([
    '## Details',
    '[Jump to details](#details)',
    '',
    '## Details',
    '',
    'Claim[^source].',
    '',
    '[^source]: [Reference](https://example.com/source)'
  ].join('\n'), 'message-a');

  assert.ok(html.includes(`<h2 id="${prefix}details"`));
  assert.ok(html.includes(`<h2 id="${prefix}details-2"`));
  assert.ok(html.includes(`href="#${prefix}details"`));
  assert.match(html, /rel="noopener noreferrer"/);
  assert.match(html, /href="#user-content-fn-source"[^>]*id="user-content-fnref-source"[^>]*data-footnote-ref=""[^>]*rel="noopener noreferrer"/);
  assert.match(html, /id="user-content-fn-source"/);
  assert.match(html, /href="#user-content-fnref-source"[^>]*aria-label="Back to reference 1"[^>]*data-footnote-backref=""[^>]*rel="noopener noreferrer"/);
});

test('namespaces heading anchors by stable message ID', () => {
  const first = render('## Summary\n\n[Jump](#summary)', 'message-a');
  const second = render('## Summary\n\n[Jump](#summary)', 'message-b');
  const firstId = `${headingPrefix('message-a')}summary`;
  const secondId = `${headingPrefix('message-b')}summary`;

  assert.ok(first.includes(`id="${firstId}"`));
  assert.ok(first.includes(`href="#${firstId}"`));
  assert.ok(second.includes(`id="${secondId}"`));
  assert.ok(second.includes(`href="#${secondId}"`));
  assert.notEqual(firstId, secondId);
});

test('uses React instance IDs when a caller has no persisted message ID', () => {
  const html = renderToStaticMarkup(createElement('div', null,
    createElement(MarkdownRenderer, { content: '## Summary' }),
    createElement(MarkdownRenderer, { content: '## Summary' })
  ));
  const ids = [...html.matchAll(/<h2 id="([^"]+)"/g)].map(match => match[1]);

  assert.equal(ids.length, 2);
  assert.notEqual(ids[0], ids[1]);
});

test('renders code copy controls with stable unique per-message block IDs', () => {
  const content = [
    '```ts',
    'const answer = 42;',
    '```',
    '',
    '```js',
    'console.log(answer);',
    '```'
  ].join('\n');
  const first = render(content, 'conversation-message-7');
  const repeated = render(content, 'conversation-message-7');
  const ids = [...first.matchAll(/<section id="([^"]+-code-\d+)" role="group"/g)].map(match => match[1]);

  assert.equal(ids.length, 2);
  assert.equal(new Set(ids).size, 2);
  assert.deepEqual(ids, [...repeated.matchAll(/<section id="([^"]+-code-\d+)" role="group"/g)].map(match => match[1]));
  for (const id of ids) {
    assert.ok(first.includes(`<pre id="${id}-content"`));
  }
  assert.match(first, /aria-label="ts code block"/);
  assert.match(first, /aria-label="js code block"/);
  assert.match(first, /aria-label="Copy ts code"/);
  assert.match(first, /aria-label="Copy js code"/);
  assert.match(first, />Copy code<\/button>/);
});

test('long code blocks start collapsed with an accessible expansion control', () => {
  const lines = Array.from({ length: 25 }, (_, index) => `const value${index} = ${index};`).join('\n');
  const html = render(`\`\`\`ts\n${lines}\n\`\`\``, 'message-long-code');

  assert.match(html, />Expand code<\/button>/);
  assert.match(html, /aria-expanded="false" aria-controls="[^"]+-content"/);
  assert.match(html, /Preview · 26 lines|Preview · 25 lines/);
  assert.match(html, /role="region" aria-label="ts code content"/);
  assert.doesNotMatch(html, /value24/);
});

test('clipboard helper copies plain text and returns accessible failure feedback on denial', async () => {
  const source = 'const value = 1;\nconsole.log(value);\n';
  let copied = '';

  assert.equal(await copyCodeToClipboard(source, { writeText: async value => { copied = value; } }), 'copied');
  assert.equal(copied, source);
  assert.equal(await copyCodeToClipboard(source, undefined), 'failed');
  assert.equal(await copyCodeToClipboard(source, { writeText: async () => { throw new Error('permission denied'); } }), 'failed');
  assert.equal(CODE_COPY_FAILURE_MESSAGE, 'Could not copy code. Select it and copy manually.');
});

test('normalizes only supported Shiki languages and leaves large or unsupported blocks as text', () => {
  assert.equal(normalizeHighlightLanguage('JS'), 'javascript');
  assert.equal(normalizeHighlightLanguage(' TypeScript '), 'typescript');
  assert.equal(normalizeHighlightLanguage('powershell'), 'powershell');
  assert.equal(normalizeHighlightLanguage('text'), undefined);
  assert.equal(normalizeHighlightLanguage('unknown-language'), undefined);
  assert.equal(canHighlightCode('const answer = 42;', 'js'), true);
  assert.equal(canHighlightCode('const answer = 42;', 'js', false), false);
  assert.equal(canHighlightCode('const answer = 42;', 'text'), false);
  assert.equal(canHighlightCode('x'.repeat(MAX_HIGHLIGHT_CODE_CHARACTERS + 1), 'js'), false);
  assert.equal(canHighlightCode(Array.from({ length: MAX_HIGHLIGHT_CODE_LINES + 1 }, () => 'x').join('\n'), 'js'), false);
});

test('does not start syntax work for an already-cancelled code block', async () => {
  const controller = new AbortController();
  controller.abort();
  assert.equal(await tokenizeCode('const answer = 42;', 'js', { signal: controller.signal }), null);
});

test('uses real Shiki tokens for supported saved code and falls back safely when token rendering is used', async () => {
  const source = 'const answer = 42;\nconsole.log(answer);';
  const tokens = await tokenizeCode(source, 'js');
  assert.ok(tokens && tokens.length > 1, 'the bundled Shiki JavaScript grammar tokenizes both source lines');
  assert.equal(tokens.map(line => line.map(token => token.content).join('')).join('\n'), source);
  assert.ok(tokens.flat().some(token => token.color), 'theme colors are provided for code tokens');
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map(offset => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255)
      .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const background = luminance('#f3f5f1');
  const highlightedMarkup = renderToStaticMarkup(createElement('pre', null, renderSyntaxTokens(tokens)));
  const renderedColors = [...highlightedMarkup.matchAll(/style="color:(#[\da-f]{6})"/gi)].map(match => match[1]!);
  assert.ok(renderedColors.length > 0, 'high contrast Shiki tokens retain their theme colors');
  const contrastRatios = renderedColors
    .map(color => {
      const foreground = luminance(color);
      return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
    });
  assert.ok(contrastRatios.every(ratio => ratio >= 4.5), `Syntax token colors must meet WCAG AA text contrast; found ${contrastRatios.map(ratio => ratio.toFixed(2)).join(', ')}.`);

  const html = renderToStaticMarkup(createElement('pre', null, renderSyntaxTokens([[
    { content: '<img onerror=alert(1)>', color: '#123456' },
    { content: ' low contrast', color: '#6a737d' },
    { content: ' safe', color: 'url(javascript:alert(1))' }
  ]])));
  assert.match(html, /data-syntax-token=""/);
  assert.match(html, /style="color:#123456"/);
  assert.doesNotMatch(html, /style="color:#6a737d"/);
  assert.match(html, /&lt;img onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<img\b|javascript:/i);
});

test('skips raw HTML and renders malformed, partial, and long streamed Markdown as text', () => {
  const partial = [
    '## Partial response **not closed',
    '',
    '<script>alert(\'xss\')</script>',
    '',
    '<iframe src="https://evil.example"></iframe>',
    '',
    '~~~tsx',
    "const value = '<img onerror=alert(1)>';"
  ].join('\n') + `\n${'stream delta '.repeat(20_000)}`;
  const html = render(partial);

  assert.match(html, /Partial response/);
  assert.match(html, /stream delta/);
  assert.doesNotMatch(html, /<script\b|<iframe\b|<img\b/i);
  assert.doesNotMatch(html, /evil\.example/);
  assert.ok(html.length > 100_000, 'the complete streamed response is retained');
});

test('renders saved inline and display equations with accessible MathML', () => {
  const html = render([
    'Euler’s identity is $e^{i\\pi} + 1 = 0$.',
    '',
    '$$',
    '\\int_0^1 x^2\\,dx = \\frac{1}{3}',
    '$$'
  ].join('\n'));

  assert.match(html, /class="katex-mathml"/);
  assert.match(html, /<math xmlns="http:\/\/www\.w3\.org\/1998\/Math\/MathML"/);
  assert.match(html, /class="katex-display" role="group" aria-label="Displayed equation" tabindex="0"/);
  assert.match(html, /class="katex-html" aria-hidden="true"/);
  assert.match(html, /euler/i);
});

test('keeps incomplete stream math literal until the assistant response is saved', () => {
  const partial = render('Answer: $\\frac{1}{2}$', 'stream-math');
  const saved = render('Answer: $\\frac{1}{2}$', 'saved-math');
  const streaming = renderToStaticMarkup(createElement(MarkdownRenderer, {
    content: 'Answer: $\\frac{1}{2}$', idPrefix: 'stream-math', renderMath: false, highlightCode: false
  }));

  assert.match(partial, /class="katex-mathml"/);
  assert.match(saved, /class="katex-mathml"/);
  assert.match(streaming, /\$\\frac\{1\}\{2\}\$/);
  assert.doesNotMatch(streaming, /<math\b|class="katex/);
});

test('renders malformed and untrusted math safely without HTML, links, or remote images', () => {
  const html = render([
    '$\\unknowncommand{x}$',
    '',
    '$\\href{https://evil.example/track}{click}$',
    '',
    '$\\includegraphics{https://evil.example/pixel.svg}$',
    '',
    '$\\htmlClass{echa-attack}{x}$',
    '',
    '<script>alert(1)</script>'
  ].join('\n\n'));

  assert.match(html, /mathcolor="#cc0000"/);
  assert.match(html, /\\unknowncommand/);
  assert.doesNotMatch(html, /<script\b|<img\b|href="https:\/\/evil\.example|class="[^"]*\becha-attack\b/i);
  assert.doesNotMatch(html, /onerror\s*=/i);
});

test('progressively renders growing assistant Markdown prefixes through the same safe renderer', () => {
  const prefixes = [
    '# Live response',
    '# Live response\n\n**Rendered as Markdown** while the stream continues.',
    '# Live response\n\n**Rendered as Markdown** while the stream continues.\n\n<script>alert(1)</script> [unsafe](javascript:alert(1))',
    '# Live response\n\n**Rendered as Markdown** while the stream continues.\n\n<script>alert(1)</script> [unsafe](javascript:alert(1))\n\n~~~tsx\nconst partial = "<img onerror=alert(1)>";'
  ];
  const html = prefixes.map(prefix => render(prefix, 'streaming-conversation-42'));
  const stableHeadingId = `${headingPrefix('streaming-conversation-42')}live-response`;

  assert.ok(html[0]?.includes(`<h1 id="${stableHeadingId}"`));
  assert.ok(html[1]?.includes(`<h1 id="${stableHeadingId}"`));
  assert.ok(html[1]?.includes('<strong>Rendered as Markdown</strong>'));
  assert.doesNotMatch(html[2] ?? '', /<script\b|href="javascript:/i);
  assert.doesNotMatch(html[3] ?? '', /<script\b|<img\b/i);
  assert.match(html[3] ?? '', /tsx code block/);
  assert.match(html[3] ?? '', /const partial/);
});
