import { Elysia } from 'elysia';
import { node } from '@elysia/node';

/** Run the owner API on loopback through Elysia's Node adapter. Hono retains all route policies. */
export function startEchaTransport(fetch: (request: Request) => Response | Promise<Response>, port: number) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('INVALID_ECHA_TRANSPORT_PORT');
  const app = new Elysia({ adapter: node() }).mount(fetch);
  app.listen({ hostname: '127.0.0.1', port, reusePort: false });
  if (!app.server) throw new Error('ECHA_TRANSPORT_START_FAILED');
  return {
    port: app.server.port,
    stop: (force = false) => app.stop(force).then(() => undefined)
  };
}
