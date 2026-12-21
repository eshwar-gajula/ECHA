import { serve } from '@hono/node-server';
import { randomBytes } from 'node:crypto';
import { createApi } from '../../src/api.js';
import { Store } from '../../src/storage.js';

// Owned child process for the loopback recovery integration test. The API
// credential is ephemeral and never leaves this process.
const store = new Store(process.env.ECHA_TEST_DB!);
const api = createApi(store, randomBytes(32).toString('hex'));
const server = serve({ fetch: api.fetch, hostname: '127.0.0.1', port: 0 });
const ready = () => {
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('GATEWAY_LISTEN_FAILED');
  process.send?.({ port: address.port });
};
if (server.address()) ready(); else server.once('listening', ready);
process.once('message', async message => {
  if (message !== 'stop') return;
  if ('closeAllConnections' in server) server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
  await api.dispose(); store.close(); process.disconnect?.();
});
