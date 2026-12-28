/** Tiny in-memory fixed-window rate limiter (per process). Good enough for a single API instance. */
const buckets = new Map<string, { count: number; resetAt: number }>();

export function allowed(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (b.count >= limit) return false;
  b.count += 1;
  return true;
}

export function retryAfterMs(key: string): number {
  const b = buckets.get(key);
  return b ? Math.max(0, b.resetAt - Date.now()) : 0;
}

const sweeper = setInterval(() => {
  const now = Date.now();
  for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
}, 60_000);
sweeper.unref?.();
