import { SignalRecommendation, TimingConfig, TrafficRecord } from '../types';
import { getIntersectionName, SATURATION_FLOW_PER_LANE_VPM } from './trafficAnalytics';
import { HYDERABAD_INTERSECTIONS } from '../data/demoDataset';

// Uploaded/detected demand can carry NaN, negatives or missing lanes;
// unsanitized, one bad row turns every green split NaN. Invalid demand
// counts as no demand, invalid lanes fall back to the 2-lane default.
const sanitizeVpm = (vpm: number): number =>
  Number.isFinite(vpm) && vpm > 0 ? vpm : 0;
const sanitizeLanes = (lanes: number): number =>
  Number.isFinite(lanes) && lanes >= 1 ? Math.floor(lanes) : 2;

export interface OptimizationOptions {
  totalCycleTimeSec?: number; // Default 120s
  minGreenSec?: number; // Default 15s
  maxGreenSec?: number; // Default 65s
  yellowSec?: number; // Default 3s
  allRedSec?: number; // Default 1s
}

export function generateSignalRecommendations(
  records: TrafficRecord[],
  options: OptimizationOptions = {}
): SignalRecommendation[] {
  const cycleTime = options.totalCycleTimeSec || 120;
  const minGreen = options.minGreenSec || 15;
  const maxGreen = options.maxGreenSec || 65;
  const yellowSec = options.yellowSec || 3;
  const allRedSec = options.allRedSec || 1;

  const totalLostTime = 4 * (yellowSec + allRedSec); // 16s lost time for 4 phases
  const totalAvailableGreen = Math.max(30, cycleTime - totalLostTime);

  // Dynamically collect unique intersections from records
  const uniqueIntersections = new Map<string, { id: string; name: string; corridor: string }>();

  records.forEach((r) => {
    if (r.intersection_id && !uniqueIntersections.has(r.intersection_id)) {
      const hydMatch = HYDERABAD_INTERSECTIONS.find((i) => i.id === r.intersection_id);
      uniqueIntersections.set(r.intersection_id, {
        id: r.intersection_id,
        name: r.intersection_name || hydMatch?.name || r.intersection_id,
        corridor: hydMatch?.corridor || 'Urban Arterial Corridor',
      });
    }
  });

  if (uniqueIntersections.size === 0) {
    HYDERABAD_INTERSECTIONS.forEach((i) => {
      uniqueIntersections.set(i.id, { id: i.id, name: i.name, corridor: i.corridor });
    });
  }

  const targetIntersections = Array.from(uniqueIntersections.values());

  // Group peak demand by intersection and approach
  const intersectionDemands: Record<string, {
    [approach: string]: { peakVpm: number; lanes: number; roadName: string };
  }> = {};

  records.forEach((r) => {
    if (!intersectionDemands[r.intersection_id]) {
      intersectionDemands[r.intersection_id] = {};
    }
    const appKey = r.approach ? (r.approach.charAt(0).toUpperCase() + r.approach.slice(1).toLowerCase()) : 'North';
    const current = intersectionDemands[r.intersection_id][appKey] || {
      peakVpm: 0,
      lanes: sanitizeLanes(r.lanes),
      roadName: r.road_name || `${appKey} Approach`,
    };
    const vpm = sanitizeVpm(r.vehicles_per_minute);
    if (vpm > current.peakVpm) {
      current.peakVpm = vpm;
    }
    intersectionDemands[r.intersection_id][appKey] = current;
  });

  const recommendations: SignalRecommendation[] = [];

  targetIntersections.forEach((intersection) => {
    const hydMatch = HYDERABAD_INTERSECTIONS.find((i) => i.id === intersection.id);
    const demands = intersectionDemands[intersection.id] || {};
    
    const approaches = ['North', 'South', 'East', 'West'];
    const flowRatios: Record<string, number> = {};
    let totalFlowRatio = 0;

    approaches.forEach((app) => {
      const d = demands[app] || {
        peakVpm: 20,
        lanes: hydMatch?.approaches[app as keyof typeof hydMatch.approaches]?.lanes || 2,
        roadName: hydMatch?.approaches[app as keyof typeof hydMatch.approaches]?.road_name || `${app} Road`,
      };
      const capacity = Math.max(1, d.lanes * SATURATION_FLOW_PER_LANE_VPM);
      const ratio = d.peakVpm / capacity;
      flowRatios[app] = Math.max(0.05, ratio);
      totalFlowRatio += flowRatios[app];
    });

    // Baseline current green timing (equal 26s per approach for 120s cycle = 104s green + 16s lost)
    const currentTiming: TimingConfig = {
      total_cycle_sec: cycleTime,
      north_green: Math.round(totalAvailableGreen * 0.25),
      south_green: Math.round(totalAvailableGreen * 0.25),
      east_green: Math.round(totalAvailableGreen * 0.25),
      west_green: Math.round(totalAvailableGreen * 0.25),
      yellow_sec: yellowSec,
      all_red_sec: allRedSec,
    };

    // Calculate Webster proportional green split
    let rawGreens: Record<string, number> = {};
    approaches.forEach((app) => {
      const prop = flowRatios[app] / totalFlowRatio;
      let rawG = Math.round(totalAvailableGreen * prop);
      // Bound by min and max green constraints
      rawG = Math.max(minGreen, Math.min(maxGreen, rawG));
      rawGreens[app] = rawG;
    });

    // Normalize so total sum equals totalAvailableGreen, redistributing
    // one second at a time to approaches that still have headroom
    // (highest flow ratio first when adding, lowest first when removing).
    // Bounds can make exact normalization impossible (e.g. 4 x minGreen
    // > available); then greens stay at the bound and the sum differs.
    let diff = totalAvailableGreen - Object.values(rawGreens).reduce((a, b) => a + b, 0);
    const byFlowDesc = [...approaches].sort((a, b) => flowRatios[b] - flowRatios[a]);
    while (diff !== 0) {
      const order = diff > 0 ? byFlowDesc : [...byFlowDesc].reverse();
      const target = order.find((app) =>
        diff > 0 ? rawGreens[app] < maxGreen : rawGreens[app] > minGreen,
      );
      if (!target) break;
      rawGreens[target] += diff > 0 ? 1 : -1;
      diff += diff > 0 ? -1 : 1;
    }

    const recommendedTiming: TimingConfig = {
      total_cycle_sec: cycleTime,
      north_green: rawGreens['North'],
      south_green: rawGreens['South'],
      east_green: rawGreens['East'],
      west_green: rawGreens['West'],
      yellow_sec: yellowSec,
      all_red_sec: allRedSec,
    };

    // Identify dominant approach
    const dominantApp = approaches.sort((a, b) => flowRatios[b] - flowRatios[a])[0];
    const dominantRoad = demands[dominantApp]?.roadName || hydMatch?.approaches[dominantApp as keyof typeof hydMatch.approaches]?.road_name || `${dominantApp} Approach`;
    const dominantCurrentG = (currentTiming as any)[`${dominantApp.toLowerCase()}_green`];
    const dominantRecG = (recommendedTiming as any)[`${dominantApp.toLowerCase()}_green`];
    const deltaG = dominantRecG - dominantCurrentG;

    // Webster: when total flow ratio Y >= 1, demand exceeds what any
    // green split inside this cycle can discharge — queues grow every
    // cycle regardless. Say so instead of claiming equilibrium.
    const oversaturated = totalFlowRatio >= 1;
    const rationale = `${dominantRoad} (${dominantApp} Approach) handles critical peak demand (${Math.round((demands[dominantApp]?.peakVpm || 30))} veh/min). Increasing green split from ${dominantCurrentG}s to ${dominantRecG}s (${deltaG >= 0 ? '+' : ''}${deltaG}s) balances volume-to-capacity ratios across all approaches under Webster equilibrium rules.` +
      (oversaturated
        ? ` Oversaturated: total flow ratio ${totalFlowRatio.toFixed(2)} >= 1, so no green split within a ${cycleTime}s cycle can clear these queues — a longer cycle, added capacity or demand reduction is required.`
        : '');

    let coordination = `Synchronize with adjacent signals along ${intersection.corridor} using a 12-18 second offset to facilitate platooned arterial flow.`;
    if (intersection.id === 'HYD-INT-01' || intersection.id === 'HYD-INT-02') {
      coordination = `Coordinate 15-second progression offset with Gachibowli Outer Ring Road corridor to clear morning IT inbound platoons.`;
    } else if (intersection.id === 'HYD-INT-05') {
      coordination = `Coordinate 20-second progression offset along Vijayawada Highway (NH-65) to prevent highway queue spillback into LB Nagar Ring Road.`;
    }

    recommendations.push({
      intersection_id: intersection.id,
      intersection_name: intersection.name,
      current_timing: currentTiming,
      recommended_timing: recommendedTiming,
      rationale,
      corridor_coordination: coordination,
      critical_movement: `${dominantApp} (${dominantRoad})`,
      confidence: oversaturated ? 'Low' : totalFlowRatio > 0.85 ? 'Medium' : 'High',
      synthetic_input_flag: true,
    });
  });

  return recommendations;
}

export function formatTimeOnly(rawTimestamp: string): string {
  if (!rawTimestamp) return '';
  let str = String(rawTimestamp).trim();
  if (str.includes('T')) {
    str = str.split('T')[1];
  } else if (str.includes(' ')) {
    const parts = str.split(' ');
    if (parts.length > 1 && (parts[0].includes('-') || parts[0].includes('/'))) {
      str = parts[1];
    }
  }
  str = str.replace(/\.[0-9]+.*$/, '').replace(/Z$/, '');
  const match = str.match(/(\d{1,2}):(\d{2})/);
  if (match) {
    const hh = match[1].padStart(2, '0');
    const mm = match[2];
    return `${hh}:${mm}`;
  }
  return str;
}

export interface TimePeriodGreenPoint {
  time: string;
  North: number;
  South: number;
  East: number;
  West: number;
  totalCycle: number;
}

export function calculateTimePeriodGreenSplits(
  records: TrafficRecord[],
  intersectionId: string,
  cycleTime: number = 120,
  minGreen: number = 15,
  maxGreen: number = 65,
  yellowSec: number = 3,
  allRedSec: number = 1
): TimePeriodGreenPoint[] {
  const filtered = records.filter((r) => r.intersection_id === intersectionId);

  // Group by time-of-day (HH:mm)
  const timeMap: Record<string, Record<string, { vpm: number; lanes: number }>> = {};

  filtered.forEach((r) => {
    const formattedTime = formatTimeOnly(r.timestamp);
    if (!formattedTime) return;

    if (!timeMap[formattedTime]) {
      timeMap[formattedTime] = {};
    }
    const appKey = r.approach ? (r.approach.charAt(0).toUpperCase() + r.approach.slice(1).toLowerCase()) : 'North';
    
    const existing = timeMap[formattedTime][appKey];
    if (!existing) {
      timeMap[formattedTime][appKey] = {
        vpm: sanitizeVpm(r.vehicles_per_minute),
        lanes: sanitizeLanes(r.lanes),
      };
    } else {
      existing.vpm = Math.max(existing.vpm, sanitizeVpm(r.vehicles_per_minute));
    }
  });

  const timestamps = Object.keys(timeMap).sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
  );

  const totalLostTime = 4 * (yellowSec + allRedSec);
  const totalAvailableGreen = Math.max(30, cycleTime - totalLostTime);

  const approaches = ['North', 'South', 'East', 'West'];

  return timestamps.map((time) => {
    const appData = timeMap[time] || {};
    const flowRatios: Record<string, number> = {};
    let totalFlowRatio = 0;

    approaches.forEach((app) => {
      const vpm = appData[app]?.vpm ?? 15;
      const lanes = appData[app]?.lanes ?? 2;
      const capacity = Math.max(1, lanes * SATURATION_FLOW_PER_LANE_VPM);
      const ratio = vpm / capacity;
      flowRatios[app] = Math.max(0.05, ratio);
      totalFlowRatio += flowRatios[app];
    });

    const rawGreens: Record<string, number> = {};
    approaches.forEach((app) => {
      const prop = flowRatios[app] / totalFlowRatio;
      let rawG = Math.round(totalAvailableGreen * prop);
      rawG = Math.max(minGreen, Math.min(maxGreen, rawG));
      rawGreens[app] = rawG;
    });

    const sumG = Object.values(rawGreens).reduce((a, b) => a + b, 0);
    const diff = totalAvailableGreen - sumG;
    if (diff !== 0) {
      const highestApp = approaches.sort((a, b) => flowRatios[b] - flowRatios[a])[0];
      rawGreens[highestApp] = Math.max(minGreen, Math.min(maxGreen, rawGreens[highestApp] + diff));
    }

    return {
      time,
      North: rawGreens['North'],
      South: rawGreens['South'],
      East: rawGreens['East'],
      West: rawGreens['West'],
      totalCycle: cycleTime,
    };
  });
}
