import Redis from 'ioredis';

export interface CacheStats {
  backend: 'redis' | 'memory';
  hits: number;
  misses: number;
  redisConnected: boolean;
}

/**
 * Cache-aside with graceful degradation.
 *
 * Redis when REDIS_URL is set and reachable; otherwise an in-process
 * Map with a *shorter* TTL (60 s vs the configured Redis TTL) so a
 * recovering Redis never serves data older than the fallback held.
 * Cache failures never fail the request — they become misses.
 */
export class CacheService {
  private redis: Redis | null = null;
  private memory = new Map<string, { value: string; expiresAt: number }>();
  private hits = 0;
  private misses = 0;

  constructor(
    redisUrl: string | undefined,
    private defaultTtlSec: number,
  ) {
    if (redisUrl) {
      this.redis = new Redis(redisUrl, {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        connectTimeout: 2_000,
        enableOfflineQueue: false,
        retryStrategy: (times) => Math.min(times * 500, 5_000),
      });
      this.redis.on('error', () => {
        /* degradation is reported via /ready + stats, not crashes */
      });
      this.redis.connect().catch(() => undefined);
    }
  }

  private get redisReady(): boolean {
    return this.redis?.status === 'ready';
  }

  async get<T>(key: string): Promise<T | null> {
    try {
      if (this.redisReady) {
        const raw = await this.redis!.get(key);
        if (raw) {
          this.hits++;
          return JSON.parse(raw) as T;
        }
      } else {
        const entry = this.memory.get(key);
        if (entry && entry.expiresAt > Date.now()) {
          this.hits++;
          return JSON.parse(entry.value) as T;
        }
        if (entry) this.memory.delete(key);
      }
    } catch {
      /* fall through to miss */
    }
    this.misses++;
    return null;
  }

  async set(key: string, value: unknown, ttlSec = this.defaultTtlSec): Promise<void> {
    const raw = JSON.stringify(value);
    try {
      if (this.redisReady) {
        await this.redis!.set(key, raw, 'EX', ttlSec);
        return;
      }
    } catch {
      /* fall back to memory below */
    }
    // Memory fallback TTL is capped at 60 s (see class comment).
    this.memory.set(key, { value: raw, expiresAt: Date.now() + Math.min(ttlSec, 60) * 1000 });
    if (this.memory.size > 500) {
      const oldest = this.memory.keys().next().value;
      if (oldest) this.memory.delete(oldest);
    }
  }

  /** Invalidate by prefix. Called after writes that change analytics inputs. */
  async invalidatePrefix(prefix: string): Promise<void> {
    for (const key of [...this.memory.keys()]) {
      if (key.startsWith(prefix)) this.memory.delete(key);
    }
    if (this.redisReady) {
      try {
        const keys = await this.redis!.keys(`${prefix}*`);
        if (keys.length) await this.redis!.del(...keys);
      } catch {
        /* TTL will expire stale entries */
      }
    }
  }

  stats(): CacheStats {
    return {
      backend: this.redisReady ? 'redis' : 'memory',
      hits: this.hits,
      misses: this.misses,
      redisConnected: this.redisReady,
    };
  }

  async ping(): Promise<boolean> {
    if (!this.redis) return false;
    try {
      return (await this.redis.ping()) === 'PONG';
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    this.redis?.disconnect();
  }
}
