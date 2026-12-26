import { describe, expect, it } from 'vitest';
import type { SignalRecommendation, TrafficRecord } from '../types';
import { generateSignalRecommendations } from './signalOptimizer';
import {
  calculateVcRatio,
  detectBottlenecks,
  getCongestionLevel,
  validateTrafficDataset,
} from './trafficAnalytics';
import { runQueueSimulation } from './trafficSimulator';

const rec = (over: Partial<TrafficRecord>): TrafficRecord =>
  ({
    timestamp: '08:30',
    intersection_id: 'HYD-INT-01',
    intersection_name: 'Cyber Towers Junction',
    approach: 'North',
    road_name: 'Test Rd',
    vehicles_per_minute: 50,
    lanes: 3,
    speed_limit: 40,
    left_turn_ratio: 0.2,
    straight_ratio: 0.6,
    right_turn_ratio: 0.2,
    incident: 'None',
    ...over,
  }) as TrafficRecord;

describe('V/C ratio and congestion classification', () => {
  it('capacity is lanes x 28 veh/min saturation flow', () => {
    expect(calculateVcRatio(84, 3)).toBe(1);
    expect(calculateVcRatio(42, 3)).toBe(0.5);
    expect(calculateVcRatio(0, 3)).toBe(0);
  });
  it('threshold boundaries', () => {
    expect(getCongestionLevel(0.59)).toBe('Low');
    expect(getCongestionLevel(0.6)).toBe('Moderate');
    expect(getCongestionLevel(0.81)).toBe('Moderate');
    expect(getCongestionLevel(0.82)).toBe('High');
    expect(getCongestionLevel(0.94)).toBe('High');
    expect(getCongestionLevel(0.95)).toBe('Severe');
    expect(getCongestionLevel(1.4)).toBe('Severe');
  });
  it('bottleneck detection flags severe approach with evidence', () => {
    const { bottlenecks } = detectBottlenecks([
      rec({ vehicles_per_minute: 220 }),
      rec({ approach: 'South', vehicles_per_minute: 20 }),
    ]);
    expect(bottlenecks[0].congestion_level).toBe('Severe');
    expect(bottlenecks[0].vc_ratio).toBeGreaterThan(2);
    expect(bottlenecks[0].capacity_per_min).toBe(84);
  });
  it('dataset validation rejects empty and reports issues', () => {
    expect(validateTrafficDataset([]).isValid).toBe(false);
    expect(validateTrafficDataset([rec({})]).recordCount).toBe(1);
  });
});

describe('Webster signal optimization', () => {
  const fourApproaches = (vpms: number[]) =>
    ['North', 'South', 'East', 'West'].map((approach, i) =>
      rec({ approach, vehicles_per_minute: vpms[i] }),
    );

  it('equal demand gives equal greens summing to cycle minus lost time', () => {
    const [r] = generateSignalRecommendations(fourApproaches([50, 50, 50, 50]));
    const t = r.recommended_timing;
    expect(t.north_green + t.south_green + t.east_green + t.west_green).toBe(104);
    expect(t.north_green).toBe(26);
    expect(t.yellow_sec).toBe(3);
    expect(t.all_red_sec).toBe(1);
  });

  it('skewed demand shifts green to the critical approach within bounds', () => {
    const [r] = generateSignalRecommendations(fourApproaches([160, 20, 20, 20]));
    const t = r.recommended_timing;
    expect(t.north_green).toBeGreaterThan(t.south_green);
    for (const g of [t.north_green, t.south_green, t.east_green, t.west_green]) {
      expect(g).toBeGreaterThanOrEqual(15);
      expect(g).toBeLessThanOrEqual(65);
    }
    expect(t.north_green + t.south_green + t.east_green + t.west_green).toBe(104);
    expect(r.critical_movement).toContain('North');
  });

  it('extreme skew clamps at max green and still sums correctly', () => {
    const [r] = generateSignalRecommendations(fourApproaches([500, 5, 5, 5]));
    const t = r.recommended_timing;
    // 3 approaches at min green 15 leave at most 104-45=59 for North.
    expect(t.north_green).toBe(59);
    expect(t.north_green + t.south_green + t.east_green + t.west_green).toBe(104);
  });

  it('NaN/negative demand and bad lanes never poison the green split', () => {
    const [r] = generateSignalRecommendations([
      rec({ approach: 'North', vehicles_per_minute: Number.NaN, lanes: Number.NaN }),
      rec({ approach: 'South', vehicles_per_minute: -40, lanes: 0 }),
      rec({ approach: 'East', vehicles_per_minute: 50 }),
      rec({ approach: 'West', vehicles_per_minute: 50 }),
    ]);
    const t = r.recommended_timing;
    for (const g of [t.north_green, t.south_green, t.east_green, t.west_green]) {
      expect(Number.isFinite(g)).toBe(true);
      expect(g).toBeGreaterThanOrEqual(15);
      expect(g).toBeLessThanOrEqual(65);
    }
    expect(t.north_green + t.south_green + t.east_green + t.west_green).toBe(104);
  });

  it('oversaturated junction (flow ratio >= 1) is flagged, not sold as equilibrium', () => {
    // 4 approaches x 84 veh/min on 3 lanes = flow ratio 1.0 each, Y = 4.
    const [r] = generateSignalRecommendations(fourApproaches([84, 84, 84, 84]));
    expect(r.confidence).toBe('Low');
    expect(r.rationale).toContain('Oversaturated');
    expect(r.rationale).toContain('no green split');
  });

  it('light demand keeps High confidence and no oversaturation warning', () => {
    const [r] = generateSignalRecommendations(fourApproaches([10, 10, 10, 10]));
    expect(r.confidence).toBe('High');
    expect(r.rationale).not.toContain('Oversaturated');
  });

  it('custom cycle and lost time are honoured', () => {
    const [r] = generateSignalRecommendations(fourApproaches([50, 50, 50, 50]), {
      totalCycleTimeSec: 90,
      yellowSec: 4,
      allRedSec: 2,
    });
    const t = r.recommended_timing;
    // 90 - 4*(4+2) = 66 available green
    expect(t.north_green + t.south_green + t.east_green + t.west_green).toBe(66);
  });
});

describe('queue simulation honesty', () => {
  const timing = (n: number, s: number, e: number, w: number) => ({
    total_cycle_sec: 120, north_green: n, south_green: s, east_green: e,
    west_green: w, yellow_sec: 3, all_red_sec: 1,
  });
  const recommendation = (current: ReturnType<typeof timing>, recommended: ReturnType<typeof timing>) =>
    ({
      intersection_id: 'HYD-INT-01',
      intersection_name: 'Cyber Towers Junction',
      current_timing: current,
      recommended_timing: recommended,
    }) as SignalRecommendation;
  const records = ['08:00', '08:30', '09:00'].flatMap((timestamp) => [
    rec({ timestamp, approach: 'North', vehicles_per_minute: 90 }),
    rec({ timestamp, approach: 'South', vehicles_per_minute: 20 }),
    rec({ timestamp, approach: 'East', vehicles_per_minute: 20 }),
    rec({ timestamp, approach: 'West', vehicles_per_minute: 20 }),
  ]);

  it('identical timings produce identical before/after (no baked-in improvement)', () => {
    const same = timing(26, 26, 26, 26);
    const result = runQueueSimulation(records, recommendation(same, same));
    expect(result.delay_change_pct).toBe(0);
    expect(result.queue_change_pct).toBe(0);
    expect(result.before_avg_delay_sec).toBe(result.after_avg_delay_sec);
  });

  it('giving green to the loaded approach reduces delay; starving it worsens delay', () => {
    const equal = timing(26, 26, 26, 26);
    const better = runQueueSimulation(records, recommendation(equal, timing(50, 18, 18, 18)));
    const worse = runQueueSimulation(records, recommendation(equal, timing(15, 30, 30, 29)));
    expect(better.delay_change_pct).toBeLessThan(0);
    expect(worse.delay_change_pct).toBeGreaterThan(0);
  });
});
