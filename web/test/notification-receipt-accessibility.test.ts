import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ActivityCenter } from '../src/ui/activity-center';
import { NotificationReceiptSettings } from '../src/ui/notification-receipt-settings';

test('receipt cleanup controls have distinct accessible names and no action for removed receipts', () => {
  const html = renderToStaticMarkup(createElement(ActivityCenter, { view: 'inbox', events: [], tasks: [],
    inboxItems: [
      { id: 'one', kind: 'personal-agent-notification', title: 'Build failed', createdAt: '2026-12-19T00:00:00Z', localReceiptState: 'delivered' },
      { id: 'two', kind: 'personal-agent-notification', title: 'Review failed', createdAt: '2026-12-19T00:00:00Z', localReceiptState: 'cleaned' }
    ], onCleanNotificationReceipt: async () => {} }));
  assert.match(html, /aria-label="Remove local receipt: Build failed"/u);
  assert.doesNotMatch(html, /aria-label="Remove local receipt: Review failed"/u);
  assert.match(html, /Local receipt · Removed/u);
});

test('orphan receipt settings exposes a labelled heading and explicit discovery control', () => {
  const html = renderToStaticMarkup(createElement(NotificationReceiptSettings, { client: null }));
  assert.match(html, /<h3[^>]*tabindex="-1"[^>]*>Orphaned notification receipts/u);
  assert.match(html, /disabled=""[^>]*>Find orphaned receipts/u);
  assert.doesNotMatch(html, /Confirm removal/u, 'No destructive confirmation appears before selection.');
});
