import assert from 'node:assert/strict';
import test from 'node:test';
import { clampTaskRailPercent, DEFAULT_TASK_RAIL_PERCENT, DEVELOPER_PANEL_STORAGE_KEY, readTaskRailPercent,
  saveTaskRailPercent, taskRailKeyboardPercent } from '../src/ui/developer-panel-layout';

test('task rail keyboard resizing respects bounds, increments and unhandled keys', () => {
  assert.equal(taskRailKeyboardPercent(30, 'ArrowLeft'), 28);
  assert.equal(taskRailKeyboardPercent(30, 'ArrowRight', true), 35);
  assert.equal(taskRailKeyboardPercent(30, 'Home'), 22);
  assert.equal(taskRailKeyboardPercent(30, 'End'), 48);
  assert.equal(taskRailKeyboardPercent(22, 'ArrowLeft'), 22);
  assert.equal(taskRailKeyboardPercent(48, 'ArrowRight'), 48);
  assert.equal(taskRailKeyboardPercent(30, 'Tab'), null);
  assert.equal(clampTaskRailPercent(Number.NaN), DEFAULT_TASK_RAIL_PERCENT);
});

test('task rail preference is bounded and survives unavailable or malformed storage', () => {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  assert.equal(readTaskRailPercent(storage), DEFAULT_TASK_RAIL_PERCENT);
  saveTaskRailPercent(storage, 80);
  assert.equal(values.get(DEVELOPER_PANEL_STORAGE_KEY), '48');
  assert.equal(readTaskRailPercent(storage), 48);
  values.set(DEVELOPER_PANEL_STORAGE_KEY, 'invalid');
  assert.equal(readTaskRailPercent(storage), DEFAULT_TASK_RAIL_PERCENT);
  assert.equal(readTaskRailPercent({ getItem() { throw new Error('unavailable'); } }), DEFAULT_TASK_RAIL_PERCENT);
  assert.doesNotThrow(() => saveTaskRailPercent({ setItem() { throw new Error('unavailable'); } }, 30));
});
