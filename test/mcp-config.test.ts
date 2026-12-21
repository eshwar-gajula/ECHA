import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mcpConfigurationFromEnvironment } from '../src/mcp-config.js';

test('MCP autonomous allowlist is a bounded subset of the UI allowlist', () => {
  const config = mcpConfigurationFromEnvironment({
    ECHA_MCP_TRANSPORT: 'stdio', ECHA_MCP_EXECUTABLE: 'C:\\tools\\mcp.exe', ECHA_MCP_ROOT: 'C:\\tools',
    ECHA_MCP_ARGS_JSON: '["--safe"]', ECHA_MCP_ALLOWED_TOOLS: 'lookup,echo', ECHA_MCP_AGENT_READ_TOOLS: 'lookup'
  });
  assert.equal(config?.transport, 'stdio');
  assert.deepEqual(config?.agentReadTools, ['lookup']);
  assert.equal(mcpConfigurationFromEnvironment({ ECHA_MCP_ALLOWED_TOOLS: 'lookup', ECHA_MCP_AGENT_READ_TOOLS: 'write' }), undefined);
  assert.equal(mcpConfigurationFromEnvironment({ ECHA_MCP_ALLOWED_TOOLS: 'lookup,lookup' }), undefined);
  assert.equal(mcpConfigurationFromEnvironment({ ECHA_MCP_ALLOWED_TOOLS: 'lookup', ECHA_MCP_AGENT_READ_TOOLS: 'lookup,lookup' }), undefined);
});

test('MCP environment parser rejects malformed process arguments and unknown transport', () => {
  assert.equal(mcpConfigurationFromEnvironment({
    ECHA_MCP_TRANSPORT: 'stdio', ECHA_MCP_EXECUTABLE: 'C:\\tools\\mcp.exe', ECHA_MCP_ROOT: 'C:\\tools',
    ECHA_MCP_ALLOWED_TOOLS: 'lookup', ECHA_MCP_ARGS_JSON: '[1]'
  }), undefined);
  assert.equal(mcpConfigurationFromEnvironment({ ECHA_MCP_TRANSPORT: 'other', ECHA_MCP_ALLOWED_TOOLS: 'lookup' }), undefined);
});
