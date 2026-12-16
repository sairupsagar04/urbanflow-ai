import { z } from 'zod';

export const trafficRecordSchema = z.object({
  timestamp: z.string().min(1).max(64),
  intersection_id: z.string().min(1).max(32),
  intersection_name: z.string().max(160).optional(),
  approach: z.enum(['North', 'South', 'East', 'West']),
  road_name: z.string().max(200).optional(),
  vehicles_per_minute: z.number().min(0).max(1000),
  lanes: z.number().int().min(1).max(12),
  speed_limit: z.number().min(0).max(200),
  left_turn_ratio: z.number().min(0).max(1),
  straight_ratio: z.number().min(0).max(1),
  right_turn_ratio: z.number().min(0).max(1),
  incident: z.string().max(80),
});

export const analyticsSummarySchema = z.object({
  records: z.array(trafficRecordSchema).min(1).max(20_000),
  /** Provenance label echoed back so synthetic input is never laundered. */
  source: z.enum(['demo', 'upload', 'sensor']).default('upload'),
});

export const detectionRunSchema = z.object({
  intersectionId: z.string().max(32).optional(),
  approach: z.enum(['north', 'south', 'east', 'west']),
  modelName: z.string().max(80).default('yolo11n'),
  executionProvider: z.enum(['webgpu', 'wasm']),
  confidenceThreshold: z.number().min(0.05).max(0.95),
  lanes: z.number().int().min(1).max(12),
  counts: z.record(z.string(), z.number().int().min(0)),
  totalVehicles: z.number().int().min(0),
  pce: z.number().min(0),
  density: z.number().min(0).max(1),
  greenTimeSec: z.number().int().min(0).max(300),
  inferenceMs: z.number().min(0),
  imageName: z.string().max(255).optional(),
});

export const importRecordsSchema = z.object({
  records: z.array(trafficRecordSchema).min(1).max(20_000),
  source: z.enum(['demo', 'upload', 'sensor', 'manual']).default('upload'),
});

export const visionEstimateSchema = z.object({
  northImage: z.string().optional(),
  southImage: z.string().optional(),
  eastImage: z.string().optional(),
  westImage: z.string().optional(),
});

export const explainSchema = z.object({
  recommendations: z.array(z.record(z.string(), z.unknown())).default([]),
  simResults: z.array(z.record(z.string(), z.unknown())).default([]),
});

export const loginSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(1).max(200),
});

export const createUserSchema = z.object({
  email: z.string().email().max(255),
  displayName: z.string().min(1).max(120),
  role: z.enum(['operator', 'engineer', 'admin']),
  password: z.string().min(8).max(200),
});

export const updateUserSchema = z.object({
  role: z.enum(['operator', 'engineer', 'admin']).optional(),
  isActive: z.boolean().optional(),
  displayName: z.string().min(1).max(120).optional(),
});

export const incidentTransitionSchema = z.object({
  to: z.enum(['acknowledged', 'in_progress', 'resolved', 'closed']),
  comment: z.string().max(2000).optional(),
});

export const incidentAssignSchema = z.object({ assigneeId: z.number().int().positive() });
export const incidentCommentSchema = z.object({ message: z.string().min(1).max(2000) });

export const evaluateIncidentsSchema = z.object({
  records: z.array(trafficRecordSchema).min(1).max(20_000),
});

export const createRecommendationSchema = z.object({
  intersectionId: z.string().min(1).max(32),
  currentTiming: z.record(z.string(), z.unknown()),
  recommendedTiming: z.record(z.string(), z.unknown()),
  rationale: z.string().min(1).max(4000),
  confidence: z.enum(['Low', 'Medium', 'High']).optional(),
  syntheticInput: z.boolean().optional(),
});

export const decisionSchema = z.object({ comment: z.string().max(2000).optional() });

export const configSchema = z.object({
  incidentVcThreshold: z.number().min(0.5).max(3),
});
