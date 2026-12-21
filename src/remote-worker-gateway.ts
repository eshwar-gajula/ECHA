import { readFile } from 'node:fs/promises';
import { createServer, type Server as HttpsServer } from 'node:https';
import { serve } from '@hono/node-server';
import type { EchaApi } from './api.js';
import { RemoteGatewayRateLimit } from './remote-gateway-rate-limit.js';

export type RemoteGatewayConfig = { host: string; port: number; certificatePath: string; privateKeyPath: string };

/** Optional TLS listener exposing only the worker protocol. The owner API stays on loopback. */
export async function startRemoteWorkerGateway(app: EchaApi, config: RemoteGatewayConfig, admission = new RemoteGatewayRateLimit()) {
  if (!/^(?:127\.0\.0\.1|0\.0\.0\.0|::1|::)$/u.test(config.host) ||
      !Number.isInteger(config.port) || config.port < 0 || config.port > 65535) throw new Error('INVALID_WORKER_GATEWAY_CONFIG');
  const [cert, key] = await Promise.all([readFile(config.certificatePath), readFile(config.privateKeyPath)]);
  if (!cert.length || !key.length || cert.length > 128_000 || key.length > 128_000) throw new Error('INVALID_WORKER_GATEWAY_CERTIFICATE');
  const fetch: typeof app.fetch = (request, ...args) => {
    const binding = args[0] as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
    if (!admission.admit(binding?.incoming?.socket?.remoteAddress)) {
      return new Response('Too many requests', { status: 429, headers: { 'retry-after': '1', 'cache-control': 'no-store' } });
    }
    const path = new URL(request.url).pathname;
    if (request.method !== 'POST' || !/^\/worker\/v1\/(?:claim|jobs\/[0-9a-f-]{36}\/(?:heartbeat|complete|abandon))$/u.test(path)) {
      return new Response('Not found', { status: 404 });
    }
    return app.fetch(request, ...args);
  };
  const server = serve({ fetch, createServer, serverOptions: { cert, key, minVersion: 'TLSv1.2',
    handshakeTimeout: 10_000, headersTimeout: 10_000, requestTimeout: 15_000, maxHeaderSize: 8192 },
    hostname: config.host, port: config.port }) as HttpsServer;
  // Admission in fetch runs after TLS and HTTP header parsing. Bound those
  // earlier stages too, including idle keep-alive connections.
  server.maxConnections = 128;
  server.maxRequestsPerSocket = 100;
  server.keepAliveTimeout = 5000;
  return server;
}

export function remoteGatewayConfig(env: NodeJS.ProcessEnv): RemoteGatewayConfig | undefined {
  if (env.ECHA_WORKER_GATEWAY_ENABLED !== '1') return undefined;
  const certificatePath = env.ECHA_WORKER_TLS_CERT, privateKeyPath = env.ECHA_WORKER_TLS_KEY;
  const port = Number(env.ECHA_WORKER_GATEWAY_PORT ?? '8767');
  const host = env.ECHA_WORKER_GATEWAY_HOST ?? '127.0.0.1';
  if (!certificatePath || !privateKeyPath || !Number.isInteger(port) || port < 1 || port > 65535 ||
      !/^(?:127\.0\.0\.1|0\.0\.0\.0|::1|::)$/u.test(host)) throw new Error('INVALID_WORKER_GATEWAY_CONFIG');
  return { host, port, certificatePath, privateKeyPath };
}
