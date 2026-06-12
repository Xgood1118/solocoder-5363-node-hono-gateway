import { RateLimitConfig, TokenBucket } from '../types';

export class RateLimiter {
  private buckets: Map<string, TokenBucket> = new Map();
  private config: RateLimitConfig;

  constructor(config: RateLimitConfig) {
    this.config = config;
  }

  private getOrCreateBucket(key: string): TokenBucket {
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = {
        tokens: this.config.burst,
        lastRefill: Date.now(),
      };
      this.buckets.set(key, bucket);
    }
    return bucket;
  }

  private refill(bucket: TokenBucket): void {
    const now = Date.now();
    const elapsed = (now - bucket.lastRefill) / 1000;
    const tokensToAdd = elapsed * this.config.rps;

    if (tokensToAdd > 0) {
      bucket.tokens = Math.min(this.config.burst, bucket.tokens + tokensToAdd);
      bucket.lastRefill = now;
    }
  }

  public tryAcquire(key: string): { allowed: boolean; remaining: number; resetTime: number } {
    const bucket = this.getOrCreateBucket(key);
    this.refill(bucket);

    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      const resetTime = this.calculateResetTime(bucket);
      return {
        allowed: true,
        remaining: Math.floor(bucket.tokens),
        resetTime,
      };
    }

    const resetTime = this.calculateResetTime(bucket);
    return {
      allowed: false,
      remaining: 0,
      resetTime,
    };
  }

  private calculateResetTime(bucket: TokenBucket): number {
    const tokensNeeded = 1;
    const secondsNeeded = tokensNeeded / this.config.rps;
    return Math.ceil((bucket.lastRefill / 1000) + secondsNeeded);
  }

  public getRemaining(key: string): number {
    const bucket = this.getOrCreateBucket(key);
    this.refill(bucket);
    return Math.floor(bucket.tokens);
  }

  public cleanup(): void {
    const now = Date.now();
    const maxIdle = 60000;
    for (const [key, bucket] of this.buckets.entries()) {
      if (now - bucket.lastRefill > maxIdle && bucket.tokens >= this.config.burst) {
        this.buckets.delete(key);
      }
    }
  }
}

export function getRateLimitKey(
  per: string | undefined,
  clientIp: string,
  headers: Record<string, string | string[] | undefined>
): string {
  if (!per || per === 'global') {
    return 'global';
  }

  if (per === 'ip') {
    return `ip:${clientIp}`;
  }

  if (per.startsWith('header:')) {
    const headerName = per.slice(7);
    const headerValue = headers[headerName.toLowerCase()] || headers[headerName];
    const value = Array.isArray(headerValue) ? headerValue[0] : headerValue;
    return `header:${headerName}:${value || 'unknown'}`;
  }

  return 'global';
}
