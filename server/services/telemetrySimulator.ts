import { HYDERABAD_INTERSECTIONS } from '../../src/data/demoDataset';
import {
  SATURATION_FLOW_PER_LANE_VPM,
  getCongestionLevel,
} from '../../src/utils/trafficAnalytics';
import type { TrafficRecord } from '../../src/types';

/**
 * Simulated sensor telemetry. This is a SIMULATOR, labelled as such in
 * every payload (`simulated: true`) and in the UI — it stands in for
 * loop detectors / camera counts that a real deployment would ingest.
 *
 * Model per approach:
 *  - base demand = lanes x saturation x junction load factor
 *  - time-of-day factor from a simulated clock (morning/evening peaks)
 *  - mean-reverting random walk so series look like traffic, not noise
 *  - optional surge multiplier per junction, decaying over ~10 ticks
 * RNG is seedable so tests are deterministic.
 */

export interface ApproachTelemetry {
  intersectionId: string;
  intersectionName: string;
  approach: string;
  roadName: string;
  lanes: number;
  vehiclesPerMinute: number;
  capacityPerMinute: number;
  vcRatio: number;
  congestionLevel: string;
  queueVehicles: number;
}

export interface TelemetryTick {
  type: 'telemetry';
  simulated: true;
  tick: number;
  simTime: string;
  emittedAt: string;
  approaches: ApproachTelemetry[];
  summary: {
    maxVcRatio: number;
    severeCount: number;
    avgVcRatio: number;
  };
}

/** Deterministic RNG (mulberry32) for tests; Math.random in prod. */
export function seededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Peak pattern: twin peaks 08:30 and 18:30, trough overnight/midday. */
export function timeOfDayFactor(hour: number): number {
  const peak = (center: number, width: number, height: number) =>
    height * Math.exp(-((hour - center) ** 2) / (2 * width ** 2));
  return 0.35 + peak(8.5, 1.4, 0.75) + peak(18.5, 1.6, 0.85) + peak(13, 1.2, 0.2);
}

interface ApproachState {
  intersectionId: string;
  intersectionName: string;
  approach: string;
  roadName: string;
  lanes: number;
  loadFactor: number;
  currentVpm: number;
  queue: number;
}

export class TelemetrySimulator {
  private states: ApproachState[] = [];
  private surges = new Map<string, number>();
  private tickCount = 0;
  private simMinutes: number;
  private rng: () => number;

  constructor(opts: { seed?: number; startHour?: number } = {}) {
    this.rng = opts.seed !== undefined ? seededRng(opts.seed) : Math.random;
    this.simMinutes = (opts.startHour ?? 8) * 60;
    for (const junction of HYDERABAD_INTERSECTIONS) {
      for (const [approach, meta] of Object.entries(junction.approaches)) {
        const loadFactor = 0.55 + this.rng() * 0.5;
        this.states.push({
          intersectionId: junction.id,
          intersectionName: junction.name,
          approach,
          roadName: meta.road_name,
          lanes: meta.lanes,
          loadFactor,
          currentVpm: meta.lanes * SATURATION_FLOW_PER_LANE_VPM * loadFactor * 0.8,
          queue: 0,
        });
      }
    }
  }

  /** Inject a demand surge at one junction (multiplier decays per tick). */
  surge(intersectionId: string, multiplier = 1.9): boolean {
    if (!this.states.some((s) => s.intersectionId === intersectionId)) return false;
    this.surges.set(intersectionId, multiplier);
    return true;
  }

  get tick(): number {
    return this.tickCount;
  }

  next(): TelemetryTick {
    this.tickCount++;
    this.simMinutes = (this.simMinutes + 5) % (24 * 60);
    const hour = this.simMinutes / 60;
    const tod = timeOfDayFactor(hour);

    const approaches: ApproachTelemetry[] = this.states.map((s) => {
      const capacity = s.lanes * SATURATION_FLOW_PER_LANE_VPM;
      const surgeMultiplier = this.surges.get(s.intersectionId) ?? 1;
      const target = capacity * s.loadFactor * tod * surgeMultiplier;
      // Mean reversion + noise: traffic inertia, not white noise.
      const noise = (this.rng() - 0.5) * capacity * 0.08;
      s.currentVpm = Math.max(2, s.currentVpm + (target - s.currentVpm) * 0.35 + noise);
      const vc = s.currentVpm / capacity;
      // Queue grows when demand exceeds effective green capacity (~55%).
      const effectiveCapacity = capacity * 0.55;
      s.queue = Math.max(0, s.queue + (s.currentVpm - effectiveCapacity) * 0.25);
      return {
        intersectionId: s.intersectionId,
        intersectionName: s.intersectionName,
        approach: s.approach,
        roadName: s.roadName,
        lanes: s.lanes,
        vehiclesPerMinute: Math.round(s.currentVpm),
        capacityPerMinute: capacity,
        vcRatio: Number(vc.toFixed(2)),
        congestionLevel: getCongestionLevel(vc),
        queueVehicles: Math.round(s.queue),
      };
    });

    for (const [id, multiplier] of this.surges) {
      const decayed = 1 + (multiplier - 1) * 0.82;
      if (decayed < 1.05) this.surges.delete(id);
      else this.surges.set(id, decayed);
    }

    const simTime = `${String(Math.floor(hour)).padStart(2, '0')}:${String(this.simMinutes % 60).padStart(2, '0')}`;
    return {
      type: 'telemetry',
      simulated: true,
      tick: this.tickCount,
      simTime,
      emittedAt: new Date().toISOString(),
      approaches,
      summary: {
        maxVcRatio: Math.max(...approaches.map((a) => a.vcRatio)),
        severeCount: approaches.filter((a) => a.congestionLevel === 'Severe').length,
        avgVcRatio: Number(
          (approaches.reduce((sum, a) => sum + a.vcRatio, 0) / approaches.length).toFixed(2),
        ),
      },
    };
  }

  /** Convert a tick to TrafficRecords for the Phase 3 incident evaluator. */
  static toRecords(tick: TelemetryTick): TrafficRecord[] {
    return tick.approaches.map((a) => ({
      timestamp: tick.simTime,
      intersection_id: a.intersectionId,
      intersection_name: a.intersectionName,
      approach: a.approach,
      road_name: a.roadName,
      vehicles_per_minute: a.vehiclesPerMinute,
      lanes: a.lanes,
      speed_limit: 40,
      left_turn_ratio: 0.2,
      straight_ratio: 0.6,
      right_turn_ratio: 0.2,
      incident: 'None',
    })) as TrafficRecord[];
  }
}
