import { describe, expect, it } from 'vitest';
import { CacheService } from '../services/cache';

describe('CacheService degradation', () => {
  it('memory fallback: set/get/invalidate with stats', async () => {
    const cache = new CacheService(undefined, 300);
    expect(await cache.get('analytics:x')).toBeNull();
    await cache.set('analytics:x', { v: 1 });
    expect(await cache.get('analytics:x')).toEqual({ v: 1 });
    await cache.invalidatePrefix('analytics:');
    expect(await cache.get('analytics:x')).toBeNull();
    const stats = cache.stats();
    expect(stats.backend).toBe('memory');
    expect(stats.hits).toBe(1);
    expect(stats.misses).toBe(2);
    await cache.close();
  });

  it('unreachable Redis never fails requests; falls back to memory', async () => {
    // Port 6399: nothing listening. ioredis retries in background;
    // get/set must still succeed via the memory fallback.
    const cache = new CacheService('redis://127.0.0.1:6399', 300);
    await cache.set('analytics:y', { v: 2 });
    expect(await cache.get('analytics:y')).toEqual({ v: 2 });
    expect(cache.stats().backend).toBe('memory');
    expect(await cache.ping()).toBe(false);
    await cache.close();
  });
});
