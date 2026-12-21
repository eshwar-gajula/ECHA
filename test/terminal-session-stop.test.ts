import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { TerminalSessions } from '../src/terminal-sessions.js';

for (const scenario of ['timeout', 'cancel', 'output-limit', 'natural'] as const) {
  test(`persistent pipe session records ${scenario} without claiming tree termination`, { timeout: 10_000 }, async () => {
    const root = mkdtempSync(join(tmpdir(), 'echa-terminal-stop-'));
    const script = scenario === 'natural' ? 'process.exit(7)' :
      scenario === 'output-limit' ? 'process.stdout.write("x".repeat(2000));setInterval(()=>{},1000)' : 'setInterval(()=>{},1000)';
    const manager = new TerminalSessions({ root, timeoutMs: scenario === 'timeout' ? 150 : 5000, outputBytes: 64,
      commands: { node: { executable: process.execPath, allowedArgs: args => args.length === 2 && args[0] === '-e' && args[1] === script } } });
    const controller = new AbortController();
    try {
      const session = await manager.start({ command: 'node', args: ['-e', script] }, controller.signal);
      if (scenario === 'cancel') controller.abort();
      let result = manager.get(session.id);
      for (let i = 0; i < 160 && result.state === 'running'; i++) {
        await delay(25); result = manager.get(session.id);
      }
      const events = result.events.filter(event => event.stream === 'state').map(event => event.text);
      if (scenario === 'natural') {
        assert.equal(result.state, 'exited'); assert.equal(result.exitCode, 7); assert.ok(events.includes('EXITED'));
      } else {
        assert.equal(result.state, 'interrupted');
        assert.ok(events.includes(scenario === 'timeout' ? 'TIMEOUT' : scenario === 'cancel' ? 'CANCELLED' : 'OUTPUT_LIMIT'));
        assert.ok(events.includes('TERMINATION_UNCERTAIN'));
        if (scenario === 'output-limit') assert.equal(result.outputTruncated, true);
      }
    } finally { manager.dispose(); rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
  });
}
