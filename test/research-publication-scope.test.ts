import assert from 'node:assert/strict';
import { test } from 'node:test';
import { publicationEvidence } from '../src/research-publication-evidence.js';
import { ingestRemoteResearchSource } from '../src/remote-research-source.js';

const now = Date.parse('2026-12-18T00:00:00Z');
const url = 'https://docs.example.org/current';
const meta = '<meta property="article:published_time" content="2025-05-10">';
const article = (identifier: string, date: string) => '<script type="application/ld+json">' +
  JSON.stringify({ '@type': 'NewsArticle', url: identifier, datePublished: date }) + '</script>';

test('body metadata cannot assign or contradict the page publication date', () => {
  const unrelated = '<meta property="article:published_time" content="2025-01-01">';
  for (const body of ['<body>', '<main>', '<article>', '<div>', 'visible text']) {
    const page = `<html><head></head>${body}${unrelated}`;
    assert.equal(publicationEvidence(page, now, url), null, body);
    assert.deepEqual(publicationEvidence(`<html><head>${meta}</head>${body}${unrelated}`, now, url),
      { date: '2025-05-10T00:00:00.000Z', basis: 'publisher-meta' });
  }
  assert.deepEqual(publicationEvidence(`<!doctype html><html><head>${meta}</head>`, now, url),
    { date: '2025-05-10T00:00:00.000Z', basis: 'publisher-meta' });
  // A body JSON-LD article can still establish a date when its identity matches.
  assert.deepEqual(publicationEvidence(`<body>${article(url, '2025-05-10')}</body>`, now, url),
    { date: '2025-05-10T00:00:00.000Z', basis: 'article-jsonld' });
});

test('embedded raw-text elements cannot impersonate publication metadata or article JSON-LD', () => {
  for (const tag of ['xmp', 'iframe', 'noembed', 'noframes']) {
    const html = `<${tag}>${meta}${article(url, '2025-01-01')}</${tag}>`;
    assert.equal(publicationEvidence(html, now, url), null, tag);
    assert.deepEqual(publicationEvidence(`<head>${meta}</head>${html}`, now, url),
      { date: '2025-05-10T00:00:00.000Z', basis: 'publisher-meta' });
  }
});

test('publication declarations inside comments, raw text and attributes are ignored', () => {
  for (const html of [`<!-- ${meta} -->`, `<script>const example = '${meta}';</script>`,
    `<style>${meta}</style>`, `<template>${meta}</template>`, `<textarea>${meta}</textarea>`,
    `<div data-example='${meta}'>Example</div>`]) {
    assert.equal(publicationEvidence(html, now, url), null, html);
    const inBody = html.startsWith('<div') || html.startsWith('<textarea');
    assert.deepEqual(publicationEvidence(html + meta, now, url), inBody ? null :
      { date: '2025-05-10T00:00:00.000Z', basis: 'publisher-meta' });
  }
});

test('JSON-LD for a related article cannot assign or conflict with the current page date', () => {
  const other = article('https://docs.example.org/related', '2025-01-01');
  const current = article(url + '#article', '2025-05-10');
  assert.equal(publicationEvidence(other, now, url), null);
  assert.deepEqual(publicationEvidence(other + current, now, url),
    { date: '2025-05-10T00:00:00.000Z', basis: 'article-jsonld' });
  assert.equal(publicationEvidence(current + article(url, '2025-05-11'), now, url), null);
  assert.equal(publicationEvidence(article('https://other.example.net/current', '2025-05-10'), now, url), null);
});

test('unidentified graph articles cannot assign or conflict with a source-bound date', () => {
  const unbound = '<script type="application/ld+json">' + JSON.stringify({ '@graph': [
    { '@type': 'NewsArticle', datePublished: '2025-01-01' }
  ] }) + '</script>';
  assert.equal(publicationEvidence(unbound, now, url), null);
  assert.deepEqual(publicationEvidence(unbound + article(url, '2025-05-10'), now, url),
    { date: '2025-05-10T00:00:00.000Z', basis: 'article-jsonld' });
  // Without a source URL the parser can still inspect an unbound declaration.
  assert.deepEqual(publicationEvidence(unbound, now), { date: '2025-01-01T00:00:00.000Z', basis: 'article-jsonld' });
});

test('remote ingestion does not attribute an unbound graph date to the requested page', async () => {
  const html = '<html><title>Current</title><script type="application/ld+json">' +
    '{"@type":"NewsArticle","datePublished":"2025-01-01"}</script><main>Current article evidence.</main></html>';
  const result = await ingestRemoteResearchSource('project', url, true, {
    projectPrivacy: () => 'cloud-assisted', resolve: async () => ['8.8.8.8'],
    request: async () => ({ status: 200, contentType: 'text/html', body: Buffer.from(html) })
  });
  assert.equal(result.publishedAt, null);
  assert.equal(result.publicationBasis, 'unknown');
});

test('remote ingestion binds publication declarations to the requested source', async () => {
  const html = '<html><title>Current</title>' + article('https://docs.example.org/related', '2025-01-01') +
    '<main><p>Current article evidence.</p></main></html>';
  const result = await ingestRemoteResearchSource('project', url, true, {
    projectPrivacy: () => 'cloud-assisted', resolve: async () => ['8.8.8.8'],
    request: async () => ({ status: 200, contentType: 'text/html', body: Buffer.from(html) })
  });
  assert.equal(result.publishedAt, null);
  assert.equal(result.publicationBasis, 'unknown');
  assert.match(result.text, /Current article evidence/u);
});
