import { createHash } from 'node:crypto';
import { createServer, request, type Server } from 'node:https';
import { readFile } from 'node:fs/promises';

type Receipt = { attempts: number; firstRequestHash?: string; sameRequest: boolean; firstResponseHash?: string; sameResponse: boolean };
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex');

/** Test-only TLS proxy. Discard one successful claim and completion response
 * after the real gateway has committed them. Store hashes only, never tokens. */
export async function startWorkerSmokeFaultProxy(certPath: string, keyPath: string, upstreamPort: number) {
  const [cert, key] = await Promise.all([readFile(certPath), readFile(keyPath)]);
  const empty = (): Receipt => ({ attempts: 0, sameRequest: true, sameResponse: true });
  let claim = empty(), complete = empty();
  let holdClaim = false;
  const server: Server = createServer({ cert, key, minVersion: 'TLSv1.2' }, async (incoming, outgoing) => {
    try {
      if (incoming.method !== 'POST' || !/^\/worker\/v1\/(?:claim|jobs\/[0-9a-f-]{36}\/(?:heartbeat|complete|abandon))$/u.test(incoming.url ?? '')) {
        outgoing.writeHead(404).end(); return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of incoming) {
        const buffer = Buffer.from(chunk as Uint8Array);
        size += buffer.length;
        if (size > 128_000) throw new Error('BODY_LIMIT');
        chunks.push(buffer);
      }
      const body = Buffer.concat(chunks);
      const response = await new Promise<{ status: number; body: Buffer; contentType: string }>((resolve, reject) => {
        const upstream = request({ hostname: '127.0.0.1', port: upstreamPort, path: incoming.url, method: 'POST',
          ca: cert, servername: 'host.docker.internal', timeout: 5000,
          headers: { authorization: incoming.headers.authorization ?? '', 'content-type': 'application/json' } }, res => {
          const parts: Buffer[] = [];
          let length = 0;
          res.on('data', (chunk: Buffer) => {
            length += chunk.length;
            if (length > 128_000) { res.destroy(new Error('BODY_LIMIT')); return; }
            parts.push(chunk);
          });
          res.once('error', reject);
          res.once('end', () => resolve({ status: res.statusCode ?? 502, body: Buffer.concat(parts), contentType: res.headers['content-type'] ?? 'application/json' }));
        });
        upstream.once('timeout', () => upstream.destroy(new Error('UPSTREAM_TIMEOUT')));
        upstream.once('error', reject);
        upstream.end(body);
      });
      let receipt: Receipt | undefined;
      if (response.status === 200 && incoming.url === '/worker/v1/claim') {
        const parsed = JSON.parse(response.body.toString('utf8')) as { job?: unknown };
        if (parsed.job) receipt = claim;
      } else if (response.status === 200 && incoming.url?.endsWith('/complete')) receipt = complete;
      if (receipt) {
        const requestHash = digest(body), responseHash = digest(response.body);
        receipt.attempts++;
        // Crash test holds the committed claim acknowledgment until the
        // container is killed. The upstream lease is already durable.
        if (receipt === claim && holdClaim) return;
        if (receipt.attempts === 1) {
          receipt.firstRequestHash = requestHash;
          receipt.firstResponseHash = responseHash;
          outgoing.destroy();
          return;
        }
        receipt.sameRequest &&= receipt.firstRequestHash === requestHash;
        receipt.sameResponse &&= receipt.firstResponseHash === responseHash;
      }
      outgoing.writeHead(response.status, { 'content-type': response.contentType, 'cache-control': 'no-store' }).end(response.body);
    } catch { if (!outgoing.destroyed) outgoing.writeHead(502).end(); }
  });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '0.0.0.0', resolve); });
  return {
    server,
    evidence: () => ({ claim: { ...claim }, complete: { ...complete } }),
    reset: (hold = false) => { claim = empty(); complete = empty(); holdClaim = hold; }
  };
}
