export type CongestionLevel = 'Low' | 'Moderate' | 'High' | 'Severe';

export type DirectionKey = 'north' | 'south' | 'east' | 'west';

export interface DirectionTimingResult {
  greenTime: number;
  congestionLevel: 'Low' | 'Medium' | 'High';
  /** Measured density 0-1 from YOLO vehicle counts (Phase 1). */
  density?: number;
  vehicleCount?: number;
}

/** Only approaches that were actually measured are present. */
export type ImageAnalysisResponse = Partial<Record<DirectionKey, DirectionTimingResult>> & {
  timestamp?: string;
};

export type TabType = 'bottlenecks' | 'optimization' | 'simulation' | 'map' | 'insights' | 'reports' | 'assumptions';

export interface FilterState {
  corridor: string;
  timeWindow: string;
  minVcRatio: number;
}

export interface TrafficRecord {
  timestamp: string; // e.g. "08:30" or "2026-08-12 08:30"
  intersection_id: string; // e.g. "HYD-INT-01"
  intersection_name?: string; // e.g. "Cyber Towers Junction"
  approach: string; // "North", "South", "East", "West"
  road_name?: string; // e.g. "HITEC City Main Rd"
  vehicles_per_minute: number;
  lanes: number;
  speed_limit: number;
  left_turn_ratio: number;
  straight_ratio: number;
  right_turn_ratio: number;
  incident: string; // "None", "Roadwork", "Accident", "Vehicle Breakdown"
}

export interface IntersectionMeta {
  id: string;
  name: string;
  area: string;
  city: string; // "Hyderabad"
  lat: number;
  lng: number;
  corridor: string; // e.g., "HITEC City - Gachibowli IT Corridor"
  approaches: {
    [key: string]: {
      road_name: string;
      lanes: number;
      speed_limit: number;
    };
  };
}

export interface PeakPeriodInfo {
  periodName: string; // 'Morning Peak', 'Evening Peak', 'Off-Peak'
  timeRange: string;
  avgVehiclesPerMin: number;
  maxVehiclesPerMin: number;
  peakIntensityPct: number;
  busiestApproach: string;
  busiestIntersection: string;
}

export interface BottleneckItem {
  rank: number;
  intersection_id: string;
  intersection_name: string;
  approach: string;
  road_name: string;
  vehicles_per_min: number;
  capacity_per_min: number;
  vc_ratio: number;
  congestion_level: CongestionLevel;
  queue_growth_rate: number; // veh/min building up
  avg_delay_sec: number;
  incident: string;
}

export interface ApproachTiming {
  approach: string; // North, South, East, West
  road_name: string;
  green_sec: number;
  yellow_sec: number;
  all_red_sec: number;
  demand_vpm: number;
}

export interface TimingConfig {
  total_cycle_sec: number;
  north_green: number;
  south_green: number;
  east_green: number;
  west_green: number;
  yellow_sec: number;
  all_red_sec: number;
}

export interface SignalRecommendation {
  intersection_id: string;
  intersection_name: string;
  current_timing: TimingConfig;
  recommended_timing: TimingConfig;
  rationale: string;
  corridor_coordination: string;
  critical_movement: string;
  confidence: 'High' | 'Medium' | 'Low';
  synthetic_input_flag: boolean;
}

export interface SimTimePoint {
  time: string; // "08:00"
  before_delay_sec: number;
  after_delay_sec: number;
  before_queue_veh: number;
  after_queue_veh: number;
  before_throughput_vpm: number;
  after_throughput_vpm: number;
}

export interface SimResult {
  intersection_id: string;
  intersection_name: string;
  before_avg_delay_sec: number;
  after_avg_delay_sec: number;
  delay_change_pct: number;
  before_max_queue_veh: number;
  after_max_queue_veh: number;
  queue_change_pct: number;
  before_throughput_vpm: number;
  after_throughput_vpm: number;
  throughput_change_pct: number;
  timeSeries: SimTimePoint[];
}

export interface AIExplanationResponse {
  executive_summary: string;
  recommendation_rationales: {
    intersection_id: string;
    intersection_name: string;
    explanation: string;
    technician_note: string;
  }[];
  assumptions: string[];
  uncertainty_warnings: string[];
}
