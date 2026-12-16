import { createHash } from 'node:crypto';
import type { TrafficRecord } from '../../src/types';
import { analyzePeakPeriods, detectBottlenecks, validateTrafficDataset } from '../../src/utils/trafficAnalytics';
import { generateSignalRecommendations } from '../../src/utils/signalOptimizer';
import { runQueueSimulation } from '../../src/utils/trafficSimulator';
import type { CacheService } from './cache';

/**
 * The heavy pure computations that used to run in the browser now run
 * here, reusing the exact same tested functions from src/utils.
 * Results are cache-aside keyed by a hash of the input records, so a
 * repeat request with identical data is served from Redis/memory and
 * the response says so (cache: 'hit' | 'miss').
 */
export interface AnalyticsSummary {
  recordCount: number;
  validation: ReturnType<typeof validateTrafficDataset>;
  peakPeriods: ReturnType<typeof analyzePeakPeriods>;
  bottlenecks: ReturnType<typeof detectBottlenecks>;
  recommendations: ReturnType<typeof generateSignalRecommendations>;
  simResults: ReturnType<typeof runQueueSimulation>[];
  computedAt: string;
  cache: 'hit' | 'miss';
}

export class AnalyticsService {
  constructor(private cache: CacheService) {}

  private keyFor(records: TrafficRecord[]): string {
    const hash = createHash('sha256').update(JSON.stringify(records)).digest('hex');
    return `analytics:summary:${hash}`;
  }

  async summary(records: TrafficRecord[]): Promise<AnalyticsSummary> {
    const key = this.keyFor(records);
    const cached = await this.cache.get<AnalyticsSummary>(key);
    if (cached) return { ...cached, cache: 'hit' };

    const recommendations = generateSignalRecommendations(records);
    const result: AnalyticsSummary = {
      recordCount: records.length,
      validation: validateTrafficDataset(records),
      peakPeriods: analyzePeakPeriods(records),
      bottlenecks: detectBottlenecks(records),
      recommendations,
      simResults: recommendations.map((rec) => runQueueSimulation(records, rec)),
      computedAt: new Date().toISOString(),
      cache: 'miss',
    };
    await this.cache.set(key, result);
    return result;
  }

  /** Called after traffic-record imports so stale summaries are dropped. */
  async invalidate(): Promise<void> {
    await this.cache.invalidatePrefix('analytics:');
  }
}
