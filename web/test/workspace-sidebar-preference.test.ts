import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSidebarCollapsed, readSidebarCollapsed, saveSidebarCollapsed, WORKSPACE_SIDEBAR_STORAGE_KEY } from '../src/ui/workspace-sidebar-preference';

test('sidebar preferences accept only the explicit collapsed value', () => {
  assert.equal(parseSidebarCollapsed('true'), true);
  for (const value of [null, '', 'false', 'TRUE', '1', '{"collapsed":true}']) assert.equal(parseSidebarCollapsed(value), false);
});

test('sidebar storage failures safely retain the expanded default', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  try {
    const values = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
      getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value)
    } });
    assert.equal(readSidebarCollapsed(), false);
    assert.equal(saveSidebarCollapsed(true), true);
    assert.equal(values.get(WORKSPACE_SIDEBAR_STORAGE_KEY), 'true');
    assert.equal(readSidebarCollapsed(), true);
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('unavailable'); } });
    assert.equal(readSidebarCollapsed(), false);
    assert.equal(saveSidebarCollapsed(false), false);
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
