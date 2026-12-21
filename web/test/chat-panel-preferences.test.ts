import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { clampPanelPercent, readPanelPercent, savePanelPercent, PANEL_WIDTH_KEY } from '../src/ui/chat-panel-preferences';

test('workspace panel width stays within usable bounds', () => {
  assert.equal(clampPanelPercent(10), 30);
  assert.equal(clampPanelPercent(95), 60);
  assert.equal(clampPanelPercent(42.6), 43);
  assert.equal(clampPanelPercent(NaN), 40);
  assert.equal(clampPanelPercent(Infinity), 40);
});

test('workspace panel width survives storage errors and validates saved values', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  let stored: string | null = null;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => { assert.equal(key, PANEL_WIDTH_KEY); return stored; },
    setItem: (key: string, value: string) => { assert.equal(key, PANEL_WIDTH_KEY); stored = value; }
  } });
  try {
    assert.equal(readPanelPercent(), 40);
    stored = 'invalid'; assert.equal(readPanelPercent(), 40);
    savePanelPercent(99); assert.equal(stored, '60'); assert.equal(readPanelPercent(), 60);
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('disabled'); } });
    assert.equal(readPanelPercent(), 40); assert.doesNotThrow(() => savePanelPercent(45));
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
