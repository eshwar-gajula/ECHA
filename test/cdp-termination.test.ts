import assert from 'node:assert/strict';
import test from 'node:test';
import { CdpClient } from '../src/cdp.js';

class TestSocket extends EventTarget {
  readyState = WebSocket.OPEN;
  sent: string[] = [];
  send(data: string) { this.sent.push(data); }
  close() { this.readyState = WebSocket.CLOSED; this.dispatchEvent(new Event('close')); }
}

function fixture() {
  const socket = new TestSocket();
  const client = Reflect.construct(CdpClient, [socket, { version: '1.3', commands: new Set(['Page.navigate']), events: new Set() }]) as CdpClient;
  return { socket, client };
}

test('forced browser termination rejects pending commands and notifies once before socket closure', async () => {
  const { socket, client } = fixture();
  const reasons: string[] = [];
  client.onClosed(reason => reasons.push(reason));
  const pending = client.send('Page.navigate');
  const rejected = assert.rejects(pending, /CDP browser terminated/u);
  assert.equal(client.terminateConnection(), true);
  assert.deepEqual(reasons, ['browser-terminated']);
  assert.equal(socket.readyState, WebSocket.CLOSED);
  assert.equal(client.terminateConnection(), false);
  await rejected;
  await assert.rejects(client.send('Page.navigate'), /not open/u);
  const late: string[] = [];
  client.onClosed(reason => late.push(reason));
  assert.deepEqual(late, ['browser-terminated']);
});

test('ordinary caller close remains distinct from forced browser loss', () => {
  const { client } = fixture();
  const reasons: string[] = [];
  client.onClosed(reason => reasons.push(reason));
  client.close();
  assert.equal(client.terminateConnection(), false);
  assert.deepEqual(reasons, ['local-close']);
});
