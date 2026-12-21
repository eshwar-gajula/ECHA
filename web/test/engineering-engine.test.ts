import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { EngineeringEngineControl } from '../src/App';

test('Engineering engine control exposes an accessible native default and excludes Codex in local-only mode', () => {
  const markup = renderToStaticMarkup(createElement(EngineeringEngineControl, {
    engine: 'codex-app-server', privacy: 'local-only', codexAvailable: true, onChange: () => {}
  }));

  assert.match(markup, /<label for="engineering-engine">Engineering engine<\/label>/);
  assert.match(markup, /<select id="engineering-engine"[^>]*aria-describedby="engineering-engine-help"/);
  assert.match(markup, /<option value="native" selected="">ECHA native providers<\/option>/,
    'stale Codex selection resets to the native option when privacy is local-only');
  assert.match(markup, /<option value="codex-app-server" disabled="">/,
    'the Codex option is disabled under local-only privacy');
});

test('cloud-assisted Codex selection explains data use and that a provider model is not required', () => {
  const markup = renderToStaticMarkup(createElement(EngineeringEngineControl, {
    engine: 'codex-app-server', privacy: 'cloud-assisted', codexAvailable: true,
    projectInstructions: 'Never expose secrets.', onChange: () => {}
  }));

  assert.match(markup, /<option value="codex-app-server" selected="">/);
  assert.match(markup, /ECHA sends the task objective, this project’s saved instructions/);
  assert.match(markup, /a temporary, bounded snapshot of allowlisted text files to your Codex account in cloud-assisted mode/);
  assert.match(markup, /for personal-agent tasks, the agent profile name, goal, personality, and instructions/);
  assert.doesNotMatch(markup, /Never expose secrets/u, 'the editor help discloses transfer without echoing private instruction content');
  assert.match(markup, /Private or ignored paths, likely-secret content, links, binary files and oversized files are excluded/);
  assert.match(markup, /hash-bound proposals for your review and approval/);
  assert.match(markup, /a ModelRegistry model is not required/);
  assert.match(markup, /ECHA-managed isolated Codex profile is available/);
});

test('Codex disclosure still covers saved project instructions while the project context is loading', () => {
  const markup = renderToStaticMarkup(createElement(EngineeringEngineControl, {
    engine: 'codex-app-server', privacy: 'cloud-assisted', codexAvailable: true, onChange: () => {}
  }));

  assert.match(markup, /saved instructions for this project, if present/);
  assert.match(markup, /for personal-agent tasks, the agent profile name, goal, personality, and instructions/);
});

test('cloud-assisted Codex selection stays disabled and stale selection resets until the isolated profile is available', () => {
  const markup = renderToStaticMarkup(createElement(EngineeringEngineControl, {
    engine: 'codex-app-server', privacy: 'cloud-assisted', codexAvailable: false,
    availabilityReason: 'CODEX_MCP_ISOLATION_UNVERIFIED', onChange: () => {}
  }));

  assert.match(markup, /<option value="native" selected="">ECHA native providers<\/option>/,
    'an unavailable Codex engine renders the native engine as selected');
  assert.match(markup, /<option value="codex-app-server" disabled="">/,
    'Codex remains unavailable until the backend gate passes');
  assert.match(markup, /CODEX_MCP_ISOLATION_UNVERIFIED/);
  assert.match(markup, /an ECHA-managed isolated Codex profile is required/);
  assert.match(markup, /aria-describedby="engineering-engine-help"/,
    'the reason is associated with the accessible engine selector');
});
