import type { TrafficRecord } from '../types';
import { apiFetch } from './auth';

/**
 * Phase 2 API client. Every call reports failure honestly so the UI can
 * label its degradation (local compute / not persisted) instead of
 * silently pretending the backend answered.
 */

export interface AnalyticsSummaryResponse {
  recordCount: number;
  peakPeriods: unknown;
  bottlenecks: unknown;
  recommendations: unknown;
  simResults: unknown;
  computedAt: string;
  cache: 'hit' | 'miss';
  source: string;
  synthetic: boolean;
}

export async function fetchAnalyticsSummary(
  records: TrafficRecord[],
  source: 'demo' | 'upload',
): Promise<AnalyticsSummaryResponse> {
  const res = await apiFetch('/api/v1/analytics/summary', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ records, source }),
  });
  if (!res.ok) throw new Error(`Analytics API ${res.status}`);
  return res.json();
}

export interface DetectionRunPayload {
  approach: 'north' | 'south' | 'east' | 'west';
  executionProvider: 'webgpu' | 'wasm';
  confidenceThreshold: number;
  lanes: number;
  counts: Record<string, number>;
  totalVehicles: number;
  pce: number;
  density: number;
  greenTimeSec: number;
  inferenceMs: number;
  imageName?: string;
}

/** Returns true when persisted, false when the DB is unavailable (503). */
export async function persistDetectionRun(run: DetectionRunPayload): Promise<boolean> {
  try {
    const res = await apiFetch('/api/v1/detection-runs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(run),
    });
    return res.ok;
  } catch {
    return false;
  }
}
