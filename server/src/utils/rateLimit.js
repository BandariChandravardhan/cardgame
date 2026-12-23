// Per-socket token bucket. Cheap protection against event flooding.
// Single-process in-memory, so no shared store needed (yet).

export class RateLimiter {
  constructor({ capacity, refillPerSecond }) {
    this.capacity = capacity;
    this.refillPerSecond = refillPerSecond;
    this.buckets = new Map(); // key -> { tokens, updatedAt }
  }

  // Returns true when the action is allowed.
  allow(key, now = Date.now()) {
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { tokens: this.capacity, updatedAt: now };
      this.buckets.set(key, bucket);
    }
    // Refill proportionally to elapsed time.
    const elapsedSeconds = (now - bucket.updatedAt) / 1000;
    if (elapsedSeconds > 0) {
      bucket.tokens = Math.min(this.capacity, bucket.tokens + elapsedSeconds * this.refillPerSecond);
      bucket.updatedAt = now;
    }
    if (bucket.tokens < 1) return false;
    bucket.tokens -= 1;
    return true;
  }

  drop(key) {
    this.buckets.delete(key);
  }
}
