type Bucket = { tokens: number; updatedAt: number; seenAt: number };

/** Bound request admission before worker authentication. Addresses come from
 * the transport socket, never from proxy-controlled headers. */
export class RemoteGatewayRateLimit {
  private readonly peers = new Map<string, Bucket>();
  private readonly global: Bucket;
  private lastSweep: number;

  constructor(private readonly now: () => number = Date.now,
    private readonly limits = { peerBurst: 120, peerPerSecond: 10, globalBurst: 600, globalPerSecond: 50, maxPeers: 4096, idleMs: 60_000 }) {
    const time = now();
    this.global = { tokens: limits.globalBurst, updatedAt: time, seenAt: time };
    this.lastSweep = time;
  }

  private refill(bucket: Bucket, time: number, burst: number, rate: number) {
    const elapsed = Math.max(0, time - bucket.updatedAt);
    bucket.tokens = Math.min(burst, bucket.tokens + elapsed * rate / 1000);
    bucket.updatedAt = Math.max(time, bucket.updatedAt);
    bucket.seenAt = time;
  }

  admit(address: string | undefined): boolean {
    if (!address || address.length > 128) return false;
    const time = this.now(), limits = this.limits;
    if (time - this.lastSweep >= limits.idleMs) {
      for (const [key, bucket] of this.peers) if (time - bucket.seenAt >= limits.idleMs) this.peers.delete(key);
      this.lastSweep = time;
    }
    this.refill(this.global, time, limits.globalBurst, limits.globalPerSecond);
    if (this.global.tokens < 1) return false;
    let peer = this.peers.get(address);
    if (!peer) {
      if (this.peers.size >= limits.maxPeers) return false;
      peer = { tokens: limits.peerBurst, updatedAt: time, seenAt: time };
      this.peers.set(address, peer);
    }
    this.refill(peer, time, limits.peerBurst, limits.peerPerSecond);
    if (peer.tokens < 1) return false;
    peer.tokens--; this.global.tokens--;
    return true;
  }
}
