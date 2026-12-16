import { desc, eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import {
  approaches,
  auditLog,
  detectionRuns,
  intersections,
  trafficRecords,
  type NewDetectionRun,
} from '../db/schema';
import { dbUnavailable } from '../middleware/errors';

/**
 * Repository layer: the only place SQL/Drizzle queries live.
 * A null db means degraded mode — every method throws a 503 ApiError
 * instead of returning invented data.
 */
export class Repositories {
  constructor(private db: Db | null) {}

  private requireDb(): Db {
    if (!this.db) throw dbUnavailable();
    return this.db;
  }

  async listIntersections() {
    const db = this.requireDb();
    const rows = await db.select().from(intersections).orderBy(intersections.id);
    const approachRows = await db.select().from(approaches);
    return rows.map((row) => ({
      ...row,
      approaches: approachRows
        .filter((a) => a.intersectionId === row.id)
        .map((a) => ({
          direction: a.direction,
          roadName: a.roadName,
          lanes: a.lanes,
          speedLimitKmh: a.speedLimitKmh,
        })),
    }));
  }

  async getIntersection(id: string) {
    const all = await this.listIntersections();
    return all.find((i) => i.id === id) ?? null;
  }

  async createDetectionRun(run: NewDetectionRun) {
    const db = this.requireDb();
    const [row] = await db.insert(detectionRuns).values(run).returning();
    return row;
  }

  async listDetectionRuns(limit = 50) {
    const db = this.requireDb();
    return db
      .select()
      .from(detectionRuns)
      .orderBy(desc(detectionRuns.createdAt))
      .limit(Math.min(Math.max(limit, 1), 200));
  }

  async importTrafficRecords(
    records: Array<{
      intersectionId: string;
      approach: string;
      observedAt: Date;
      vehiclesPerMinute: number;
      lanes: number;
      speedLimitKmh?: number;
      incident?: string;
      source: string;
    }>,
  ): Promise<number> {
    const db = this.requireDb();
    if (records.length === 0) return 0;
    // Chunked insert keeps parameter count well under Postgres limits.
    let inserted = 0;
    for (let i = 0; i < records.length; i += 500) {
      const chunk = records.slice(i, i + 500);
      await db.insert(trafficRecords).values(chunk);
      inserted += chunk.length;
    }
    return inserted;
  }

  async countTrafficRecords(): Promise<number> {
    const db = this.requireDb();
    const [row] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(trafficRecords);
    return row?.count ?? 0;
  }

  async appendAudit(entry: {
    actorUserId?: number | null;
    action: string;
    entityType: string;
    entityId?: string;
    details?: unknown;
    requestId?: string;
  }): Promise<void> {
    if (!this.db) return; // audit is best-effort in degraded mode; never blocks the request
    try {
      await this.db.insert(auditLog).values({
        actorUserId: entry.actorUserId ?? null,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId,
        details: entry.details as never,
        requestId: entry.requestId,
      });
    } catch {
      // Swallow: a failed audit write must not fail the user request.
      // Phase 3 revisits this for approval actions where audit is mandatory.
    }
  }

  async intersectionExists(id: string): Promise<boolean> {
    const db = this.requireDb();
    const rows = await db
      .select({ id: intersections.id })
      .from(intersections)
      .where(eq(intersections.id, id))
      .limit(1);
    return rows.length > 0;
  }
}
