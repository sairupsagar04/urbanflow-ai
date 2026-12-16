import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';

/**
 * Phase 2 schema. Tables for Phase 3 workflows (users, incidents,
 * approvals, audit_log) exist now so migrations are additive later;
 * no auth logic uses them yet.
 */

export const userRoleEnum = pgEnum('user_role', ['operator', 'engineer', 'admin']);
export const incidentStatusEnum = pgEnum('incident_status', [
  'new', 'acknowledged', 'in_progress', 'resolved', 'closed',
]);
export const incidentSeverityEnum = pgEnum('incident_severity', [
  'low', 'medium', 'high', 'critical',
]);
export const recommendationStatusEnum = pgEnum('recommendation_status', [
  'draft', 'pending_approval', 'approved', 'rejected', 'applied',
]);

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  displayName: varchar('display_name', { length: 120 }).notNull(),
  role: userRoleEnum('role').notNull().default('operator'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const intersections = pgTable('intersections', {
  id: varchar('id', { length: 32 }).primaryKey(), // e.g. HYD-INT-01
  name: varchar('name', { length: 160 }).notNull(),
  area: varchar('area', { length: 120 }).notNull(),
  city: varchar('city', { length: 80 }).notNull().default('Hyderabad'),
  lat: doublePrecision('lat').notNull(),
  lng: doublePrecision('lng').notNull(),
  corridor: varchar('corridor', { length: 200 }).notNull(),
  isDemo: boolean('is_demo').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const approaches = pgTable(
  'approaches',
  {
    id: serial('id').primaryKey(),
    intersectionId: varchar('intersection_id', { length: 32 })
      .notNull()
      .references(() => intersections.id, { onDelete: 'cascade' }),
    direction: varchar('direction', { length: 16 }).notNull(), // North/South/East/West
    roadName: varchar('road_name', { length: 200 }).notNull(),
    lanes: integer('lanes').notNull(),
    speedLimitKmh: integer('speed_limit_kmh').notNull(),
  },
  (t) => [uniqueIndex('approaches_intersection_direction_uq').on(t.intersectionId, t.direction)],
);

export const trafficRecords = pgTable(
  'traffic_records',
  {
    id: serial('id').primaryKey(),
    intersectionId: varchar('intersection_id', { length: 32 })
      .notNull()
      .references(() => intersections.id, { onDelete: 'cascade' }),
    approach: varchar('approach', { length: 16 }).notNull(),
    observedAt: timestamp('observed_at', { withTimezone: true }).notNull(),
    vehiclesPerMinute: doublePrecision('vehicles_per_minute').notNull(),
    lanes: integer('lanes').notNull(),
    speedLimitKmh: integer('speed_limit_kmh'),
    leftTurnRatio: doublePrecision('left_turn_ratio'),
    straightRatio: doublePrecision('straight_ratio'),
    rightTurnRatio: doublePrecision('right_turn_ratio'),
    incident: varchar('incident', { length: 80 }).notNull().default('None'),
    /** demo | upload | sensor | manual — provenance is never hidden. */
    source: varchar('source', { length: 32 }).notNull().default('upload'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('traffic_records_intersection_time_idx').on(t.intersectionId, t.observedAt),
  ],
);

export const detectionRuns = pgTable(
  'detection_runs',
  {
    id: serial('id').primaryKey(),
    intersectionId: varchar('intersection_id', { length: 32 }).references(
      () => intersections.id,
      { onDelete: 'set null' },
    ),
    approach: varchar('approach', { length: 16 }).notNull(),
    modelName: varchar('model_name', { length: 80 }).notNull().default('yolo11n'),
    executionProvider: varchar('execution_provider', { length: 32 }).notNull(),
    confidenceThreshold: doublePrecision('confidence_threshold').notNull(),
    lanes: integer('lanes').notNull(),
    counts: jsonb('counts').$type<Record<string, number>>().notNull(),
    totalVehicles: integer('total_vehicles').notNull(),
    pce: doublePrecision('pce').notNull(),
    density: doublePrecision('density').notNull(),
    greenTimeSec: integer('green_time_sec').notNull(),
    inferenceMs: doublePrecision('inference_ms').notNull(),
    imageName: varchar('image_name', { length: 255 }),
    createdByUserId: integer('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('detection_runs_created_idx').on(t.createdAt)],
);

export const signalRecommendations = pgTable('signal_recommendations', {
  id: serial('id').primaryKey(),
  intersectionId: varchar('intersection_id', { length: 32 })
    .notNull()
    .references(() => intersections.id, { onDelete: 'cascade' }),
  status: recommendationStatusEnum('status').notNull().default('draft'),
  currentTiming: jsonb('current_timing').notNull(),
  recommendedTiming: jsonb('recommended_timing').notNull(),
  rationale: text('rationale').notNull(),
  confidence: varchar('confidence', { length: 16 }).notNull().default('Medium'),
  syntheticInput: boolean('synthetic_input').notNull().default(true),
  createdByUserId: integer('created_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const incidents = pgTable(
  'incidents',
  {
    id: serial('id').primaryKey(),
    intersectionId: varchar('intersection_id', { length: 32 })
      .notNull()
      .references(() => intersections.id, { onDelete: 'cascade' }),
    approach: varchar('approach', { length: 16 }),
    severity: incidentSeverityEnum('severity').notNull(),
    status: incidentStatusEnum('status').notNull().default('new'),
    title: varchar('title', { length: 240 }).notNull(),
    evidence: jsonb('evidence').notNull(), // metrics snapshot at trigger time
    assignedToUserId: integer('assigned_to_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    slaDueAt: timestamp('sla_due_at', { withTimezone: true }).notNull(),
    escalatedAt: timestamp('escalated_at', { withTimezone: true }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('incidents_status_sla_idx').on(t.status, t.slaDueAt)],
);

export const approvals = pgTable('approvals', {
  id: serial('id').primaryKey(),
  recommendationId: integer('recommendation_id')
    .notNull()
    .references(() => signalRecommendations.id, { onDelete: 'cascade' }),
  requestedByUserId: integer('requested_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  decidedByUserId: integer('decided_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  decision: varchar('decision', { length: 16 }), // approved | rejected | null while pending
  comment: text('comment'),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Append-only: no update/delete paths are exposed in repositories. */
export const auditLog = pgTable(
  'audit_log',
  {
    id: serial('id').primaryKey(),
    actorUserId: integer('actor_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    action: varchar('action', { length: 80 }).notNull(),
    entityType: varchar('entity_type', { length: 80 }).notNull(),
    entityId: varchar('entity_id', { length: 80 }),
    details: jsonb('details'),
    requestId: varchar('request_id', { length: 80 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('audit_log_created_idx').on(t.createdAt)],
);

export type IntersectionRow = typeof intersections.$inferSelect;
export type DetectionRunRow = typeof detectionRuns.$inferSelect;
export type NewDetectionRun = typeof detectionRuns.$inferInsert;

/** Rotating refresh tokens: only the SHA-256 hash is stored. Reuse of a
 * rotated token revokes the whole family (theft detection). */
export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    familyId: varchar('family_id', { length: 64 }).notNull(),
    tokenHash: varchar('token_hash', { length: 128 }).notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    replacedById: integer('replaced_by_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('refresh_tokens_user_idx').on(t.userId), index('refresh_tokens_family_idx').on(t.familyId)],
);

/** Incident comments + lifecycle history in one append-only stream. */
export const incidentEvents = pgTable(
  'incident_events',
  {
    id: serial('id').primaryKey(),
    incidentId: integer('incident_id')
      .notNull()
      .references(() => incidents.id, { onDelete: 'cascade' }),
    actorUserId: integer('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    type: varchar('type', { length: 32 }).notNull(), // created|comment|transition|assignment|escalation
    message: text('message').notNull(),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('incident_events_incident_idx').on(t.incidentId, t.createdAt)],
);

export const notifications = pgTable(
  'notifications',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: varchar('type', { length: 48 }).notNull(),
    title: varchar('title', { length: 240 }).notNull(),
    body: text('body').notNull(),
    entityType: varchar('entity_type', { length: 48 }),
    entityId: varchar('entity_id', { length: 80 }),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('notifications_user_unread_idx').on(t.userId, t.readAt)],
);

/** The currently-applied timing plan per intersection (before/after audit). */
export const timingPlans = pgTable('timing_plans', {
  id: serial('id').primaryKey(),
  intersectionId: varchar('intersection_id', { length: 32 })
    .notNull()
    .unique()
    .references(() => intersections.id, { onDelete: 'cascade' }),
  timing: jsonb('timing').notNull(),
  sourceRecommendationId: integer('source_recommendation_id').references(
    () => signalRecommendations.id,
    { onDelete: 'set null' },
  ),
  appliedByUserId: integer('applied_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  appliedAt: timestamp('applied_at', { withTimezone: true }).notNull().defaultNow(),
});

export const systemConfig = pgTable('system_config', {
  key: varchar('key', { length: 80 }).primaryKey(),
  value: jsonb('value').notNull(),
  updatedByUserId: integer('updated_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export type UserRow = typeof users.$inferSelect;
export type IncidentRow = typeof incidents.$inferSelect;
export type RecommendationRow = typeof signalRecommendations.$inferSelect;
