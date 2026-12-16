import { BottleneckItem, CongestionLevel, PeakPeriodInfo, TrafficRecord } from '../types';
import { HYDERABAD_INTERSECTIONS } from '../data/demoDataset';

// Saturation flow capacity per lane per minute (typical urban signalized intersection ~1680 - 1800 veh/hr/lane = 28 - 30 vpm/lane)
export const SATURATION_FLOW_PER_LANE_VPM = 28;

export interface DataValidationResult {
  isValid: boolean;
  errors: string[];
  warnings: string[];
  recordCount: number;
  intersectionCount: number;
}

export function validateTrafficDataset(records: any[]): DataValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!Array.isArray(records) || records.length === 0) {
    return {
      isValid: false,
      errors: ['Dataset is empty or invalid format.'],
      warnings: [],
      recordCount: 0,
      intersectionCount: 0,
    };
  }

  const requiredFields = [
    'timestamp',
    'intersection_id',
    'approach',
    'vehicles_per_minute',
    'lanes',
    'speed_limit',
  ];

  const firstRecord = records[0];
  for (const field of requiredFields) {
    if (!(field in firstRecord)) {
      errors.push(`Missing required field: '${field}'`);
    }
  }

  const intersections = new Set<string>();
  let invalidVpmCount = 0;
  let ratioMismatchCount = 0;

  records.forEach((r, idx) => {
    if (r.intersection_id) intersections.add(String(r.intersection_id));
    
    const vpm = Number(r.vehicles_per_minute);
    if (isNaN(vpm) || vpm < 0) {
      invalidVpmCount++;
    }

    const left = Number(r.left_turn_ratio || 0);
    const straight = Number(r.straight_ratio || 0.7);
    const right = Number(r.right_turn_ratio || 0);
    const totalRatio = left + straight + right;
    if (totalRatio > 0 && Math.abs(totalRatio - 1.0) > 0.15) {
      ratioMismatchCount++;
    }
  });

  if (invalidVpmCount > 0) {
    errors.push(`Found ${invalidVpmCount} rows with negative or invalid vehicles_per_minute.`);
  }

  if (ratioMismatchCount > 0) {
    warnings.push(`${ratioMismatchCount} rows have turning ratios that do not sum to 1.0 (auto-normalized during analysis).`);
  }

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
    recordCount: records.length,
    intersectionCount: intersections.size,
  };
}

export function getIntersectionName(id: string): string {
  const match = HYDERABAD_INTERSECTIONS.find((i) => i.id === id);
  if (match) return match.name;
  return id;
}

export function calculateVcRatio(vpm: number, lanes: number): number {
  const capacity = Math.max(1, lanes * SATURATION_FLOW_PER_LANE_VPM);
  return Number((vpm / capacity).toFixed(2));
}

export function getCongestionLevel(vcRatio: number): CongestionLevel {
  if (vcRatio < 0.60) return 'Low';
  if (vcRatio < 0.82) return 'Moderate';
  if (vcRatio < 0.95) return 'High';
  return 'Severe';
}

export function analyzePeakPeriods(records: TrafficRecord[]): PeakPeriodInfo[] {
  if (!records || records.length === 0) return [];

  const timeGroups: Record<string, { totalVpm: number; count: number; maxVpm: number; maxApproach: string; maxIntersection: string }> = {};

  records.forEach((r) => {
    const time = r.timestamp;
    if (!timeGroups[time]) {
      timeGroups[time] = { totalVpm: 0, count: 0, maxVpm: 0, maxApproach: '', maxIntersection: '' };
    }
    timeGroups[time].totalVpm += r.vehicles_per_minute;
    timeGroups[time].count += 1;
    if (r.vehicles_per_minute > timeGroups[time].maxVpm) {
      timeGroups[time].maxVpm = r.vehicles_per_minute;
      timeGroups[time].maxApproach = `${r.approach} (${getIntersectionName(r.intersection_id)})`;
      timeGroups[time].maxIntersection = getIntersectionName(r.intersection_id);
    }
  });

  const timeSeries = Object.entries(timeGroups).map(([time, data]) => ({
    time,
    avgVpm: data.totalVpm / (data.count || 1),
    maxVpm: data.maxVpm,
    busiestApproach: data.maxApproach,
    busiestIntersection: data.maxIntersection,
  }));

  // Define morning peak (07:30 to 10:30), evening peak (17:00 to 20:30), off peak
  const morningRecords = timeSeries.filter((t) => t.time >= '07:30' && t.time <= '10:30');
  const eveningRecords = timeSeries.filter((t) => t.time >= '17:00' && t.time <= '20:30');
  const offPeakRecords = timeSeries.filter((t) => (t.time < '07:30' || (t.time > '10:30' && t.time < '17:00') || t.time > '20:30'));

  const overallMax = Math.max(...timeSeries.map((t) => t.avgVpm), 1);

  const calcPeriod = (name: string, range: string, subset: typeof timeSeries): PeakPeriodInfo => {
    if (subset.length === 0) {
      return {
        periodName: name,
        timeRange: range,
        avgVehiclesPerMin: 0,
        maxVehiclesPerMin: 0,
        peakIntensityPct: 0,
        busiestApproach: 'N/A',
        busiestIntersection: 'N/A',
      };
    }
    const avg = subset.reduce((acc, curr) => acc + curr.avgVpm, 0) / subset.length;
    const maxItem = [...subset].sort((a, b) => b.avgVpm - a.avgVpm)[0];
    const intensity = Math.min(100, Math.round((avg / overallMax) * 100));

    return {
      periodName: name,
      timeRange: range,
      avgVehiclesPerMin: Math.round(avg),
      maxVehiclesPerMin: Math.round(maxItem.maxVpm),
      peakIntensityPct: intensity,
      busiestApproach: maxItem.busiestApproach,
      busiestIntersection: maxItem.busiestIntersection,
    };
  };

  return [
    calcPeriod('Morning Peak', '07:30 – 10:30', morningRecords),
    calcPeriod('Evening Peak', '17:00 – 20:30', eveningRecords),
    calcPeriod('Off-Peak', 'Intermittent Windows', offPeakRecords),
  ];
}

export interface BottleneckAnalysisResult {
  bottlenecks: BottleneckItem[];
  bottleneckCount: number; // Exact count of identified bottlenecks
  totalApproachesEvaluated: number;
}

export function detectBottlenecks(records: TrafficRecord[]): BottleneckAnalysisResult {
  if (!records || records.length === 0) {
    return { bottlenecks: [], bottleneckCount: 0, totalApproachesEvaluated: 0 };
  }

  // Aggregate by Intersection + Approach
  const map: Record<string, {
    intersection_id: string;
    intersection_name: string;
    approach: string;
    road_name: string;
    totalVpm: number;
    count: number;
    maxVpm: number;
    lanes: number;
    incidents: Set<string>;
  }> = {};

  records.forEach((r) => {
    const key = `${r.intersection_id}__${r.approach}`;
    if (!map[key]) {
      map[key] = {
        intersection_id: r.intersection_id,
        intersection_name: getIntersectionName(r.intersection_id),
        approach: r.approach,
        road_name: r.road_name || `${r.approach} Approach`,
        totalVpm: 0,
        count: 0,
        maxVpm: 0,
        lanes: r.lanes || 2,
        incidents: new Set(),
      };
    }

    map[key].totalVpm += r.vehicles_per_minute;
    map[key].count += 1;
    if (r.vehicles_per_minute > map[key].maxVpm) {
      map[key].maxVpm = r.vehicles_per_minute;
    }
    if (r.incident && r.incident !== 'None') {
      map[key].incidents.add(r.incident);
    }
  });

  const totalApproaches = Object.keys(map).length;

  const items: BottleneckItem[] = Object.values(map).map((entry) => {
    // We base peak bottleneck severity on peak 85th percentile / max vpm
    const avgVpm = Math.round(entry.totalVpm / (entry.count || 1));
    const peakVpm = entry.maxVpm;
    const capacityVpm = entry.lanes * SATURATION_FLOW_PER_LANE_VPM;
    const vcRatio = Number((peakVpm / capacityVpm).toFixed(2));
    const level = getCongestionLevel(vcRatio);

    // Queue growth rate estimation (veh/min accumulation when demand > capacity)
    const growthRate = Math.max(0, peakVpm - Math.round(capacityVpm * 0.45)); // assuming 45% effective green split
    
    // Estimated delay using simplified queuing formula
    const avgDelay = Math.round(18 + Math.pow(vcRatio, 2.5) * 42);

    const incidentText = entry.incidents.size > 0 ? Array.from(entry.incidents).join(', ') : 'None';

    return {
      rank: 0,
      intersection_id: entry.intersection_id,
      intersection_name: entry.intersection_name,
      approach: entry.approach,
      road_name: entry.road_name,
      vehicles_per_min: peakVpm,
      capacity_per_min: capacityVpm,
      vc_ratio: vcRatio,
      congestion_level: level,
      queue_growth_rate: growthRate,
      avg_delay_sec: avgDelay,
      incident: incidentText,
    };
  });

  // Sort by VC ratio descending & queue growth rate
  items.sort((a, b) => b.vc_ratio - a.vc_ratio || b.queue_growth_rate - a.queue_growth_rate);

  // Filter true bottlenecks (High or Severe or Moderate with incidents)
  const bottlenecksOnly = items.filter((item) => item.congestion_level === 'High' || item.congestion_level === 'Severe' || item.vc_ratio >= 0.78);
  
  // Assign ranks
  const rankedBottlenecks = (bottlenecksOnly.length > 0 ? bottlenecksOnly : items).map((item, idx) => ({
    ...item,
    rank: idx + 1,
  }));

  return {
    bottlenecks: rankedBottlenecks,
    bottleneckCount: rankedBottlenecks.length,
    totalApproachesEvaluated: totalApproaches,
  };
}
