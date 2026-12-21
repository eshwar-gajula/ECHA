import assert from 'node:assert/strict';
import { test } from 'node:test';
import { workspaceConnectionStatus, workspaceConnectionLabels } from '../src/workspace-connection-status.js';

test('workspace connection indicator reflects authenticated project discovery', () => {
  assert.equal(workspaceConnectionStatus({ isSuccess: false, isError: false, isFetching: true }), 'connecting');
  assert.equal(workspaceConnectionStatus({ isSuccess: true, isError: false, isFetching: false }), 'connected');
  assert.equal(workspaceConnectionStatus({ isSuccess: true, isError: false, isFetching: true }), 'connected');
  assert.equal(workspaceConnectionStatus({ isSuccess: false, isError: true, isFetching: false }), 'offline');
  assert.equal(workspaceConnectionStatus({ isSuccess: true, isError: true, isFetching: true }), 'offline');
  assert.equal(workspaceConnectionStatus({ isSuccess: false, isError: false, isFetching: false }), 'offline');
  assert.equal(workspaceConnectionLabels.connected, 'Connected');
});
