import { and, desc, eq, inArray, isNull, lt, or } from 'drizzle-orm';
import type { Db } from '../db/client';
import {
  approvals,
  auditLog,
  incidentEvents,
  incidents,
  notifications,
  refreshTokens,
  signalRecommendations,
  systemConfig,
  timingPlans,
  users,
} from '../db/schema';
import { dbUnavailable } from '../middleware/errors';
import type { Role } from '../services/authService';

/**
 * Phase 3 repositories: users/auth, incidents, recommendations,
 * notifications, audit, config. Workflow mutations that must be
 * audited run inside db.transaction so state + audit commit together
 * or not at all.
 */
export class WorkflowRepositories {
  constructor(private db: Db | null) {}

  requireDb(): Db {
    if (!this.db) throw dbUnavailable();
    return this.db;
  }

  // ---- Users / auth ----
  async findUserByEmail(email: string) {
    const db = this.requireDb();
    const [row] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    return row ?? null;
  }
  async findUserById(id: number) {
    const db = this.requireDb();
    const [row] = await db.select().from(users).where(eq(users.id, id)).limit(1);
    return row ?? null;
  }
  async listUsers() {
    const db = this.requireDb();
    return db
      .select({
        id: users.id, email: users.email, displayName: users.displayName,
        role: users.role, isActive: users.isActive, createdAt: users.createdAt,
      })
      .from(users)
      .orderBy(users.id);
  }
  async createUser(input: { email: string; displayName: string; role: Role; passwordHash: string }) {
    const db = this.requireDb();
    const [row] = await db.insert(users).values(input).returning();
    return row;
  }
  async updateUser(id: number, patch: { role?: Role; isActive?: boolean; displayName?: string }) {
    const db = this.requireDb();
    const [row] = await db
      .update(users)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(users.id, id))
      .returning();
    return row ?? null;
  }
  async userIdsByRole(roles: Role[]): Promise<number[]> {
    const db = this.requireDb();
    const rows = await db
      .select({ id: users.id })
      .from(users)
      .where(and(inArray(users.role, roles), eq(users.isActive, true)));
    return rows.map((r) => r.id);
  }

  async storeRefreshToken(input: {
    userId: number; familyId: string; tokenHash: string; expiresAt: Date;
  }) {
    const db = this.requireDb();
    const [row] = await db.insert(refreshTokens).values(input).returning();
    return row;
  }
  async findRefreshToken(tokenHash: string) {
    const db = this.requireDb();
    const [row] = await db
      .select()
      .from(refreshTokens)
      .where(eq(refreshTokens.tokenHash, tokenHash))
      .limit(1);
    return row ?? null;
  }
  async revokeRefreshToken(id: number, replacedById?: number) {
    const db = this.requireDb();
    await db
      .update(refreshTokens)
      .set({ revokedAt: new Date(), replacedById: replacedById ?? null })
      .where(eq(refreshTokens.id, id));
  }
  async revokeRefreshFamily(familyId: string) {
    const db = this.requireDb();
    await db
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(refreshTokens.familyId, familyId), isNull(refreshTokens.revokedAt)));
  }

  // ---- Audit (append-only; mandatory inside workflow transactions) ----
  async auditTx(
    tx: Db,
    entry: {
      actorUserId?: number | null; action: string; entityType: string;
      entityId?: string; details?: unknown; requestId?: string;
    },
  ) {
    await tx.insert(auditLog).values({
      actorUserId: entry.actorUserId ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      details: entry.details as never,
      requestId: entry.requestId,
    });
  }
  async listAudit(filters: { action?: string; entityType?: string; actorUserId?: number; limit?: number }) {
    const db = this.requireDb();
    const conditions = [];
    if (filters.action) conditions.push(eq(auditLog.action, filters.action));
    if (filters.entityType) conditions.push(eq(auditLog.entityType, filters.entityType));
    if (filters.actorUserId) conditions.push(eq(auditLog.actorUserId, filters.actorUserId));
    return db
      .select()
      .from(auditLog)
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(auditLog.createdAt))
      .limit(Math.min(Math.max(filters.limit ?? 100, 1), 500));
  }

  // ---- Notifications ----
  async notify(userIds: number[], n: {
    type: string; title: string; body: string; entityType?: string; entityId?: string;
  }) {
    if (!userIds.length) return;
    const db = this.requireDb();
    await db.insert(notifications).values(userIds.map((userId) => ({ userId, ...n })));
  }
  async listNotifications(userId: number) {
    const db = this.requireDb();
    return db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, userId))
      .orderBy(desc(notifications.createdAt))
      .limit(100);
  }
  async markNotificationRead(userId: number, id: number) {
    const db = this.requireDb();
    const [row] = await db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(and(eq(notifications.id, id), eq(notifications.userId, userId)))
      .returning();
    return row ?? null;
  }

  // ---- Incidents ----
  async findOpenIncident(intersectionId: string, approach: string | null) {
    const db = this.requireDb();
    const [row] = await db
      .select()
      .from(incidents)
      .where(
        and(
          eq(incidents.intersectionId, intersectionId),
          approach ? eq(incidents.approach, approach) : isNull(incidents.approach),
          inArray(incidents.status, ['new', 'acknowledged', 'in_progress']),
        ),
      )
      .limit(1);
    return row ?? null;
  }
  async listIncidents(status?: string) {
    const db = this.requireDb();
    return db
      .select()
      .from(incidents)
      .where(status ? eq(incidents.status, status as never) : undefined)
      .orderBy(desc(incidents.createdAt))
      .limit(200);
  }
  async getIncident(id: number) {
    const db = this.requireDb();
    const [row] = await db.select().from(incidents).where(eq(incidents.id, id)).limit(1);
    if (!row) return null;
    const events = await db
      .select()
      .from(incidentEvents)
      .where(eq(incidentEvents.incidentId, id))
      .orderBy(incidentEvents.createdAt);
    return { ...row, events };
  }
  async breachedIncidents(now: Date) {
    const db = this.requireDb();
    return db
      .select()
      .from(incidents)
      .where(
        and(
          inArray(incidents.status, ['new', 'acknowledged', 'in_progress']),
          lt(incidents.slaDueAt, now),
          isNull(incidents.escalatedAt),
        ),
      );
  }

  // ---- Recommendations / approvals / timing plans ----
  async listRecommendations(status?: string) {
    const db = this.requireDb();
    return db
      .select()
      .from(signalRecommendations)
      .where(status ? eq(signalRecommendations.status, status as never) : undefined)
      .orderBy(desc(signalRecommendations.createdAt))
      .limit(200);
  }
  async getRecommendation(id: number) {
    const db = this.requireDb();
    const [row] = await db
      .select()
      .from(signalRecommendations)
      .where(eq(signalRecommendations.id, id))
      .limit(1);
    if (!row) return null;
    const approvalRows = await db
      .select()
      .from(approvals)
      .where(eq(approvals.recommendationId, id))
      .orderBy(desc(approvals.createdAt));
    return { ...row, approvals: approvalRows };
  }
  async getTimingPlan(intersectionId: string) {
    const db = this.requireDb();
    const [row] = await db
      .select()
      .from(timingPlans)
      .where(eq(timingPlans.intersectionId, intersectionId))
      .limit(1);
    return row ?? null;
  }

  // ---- System config ----
  async getConfig<T>(key: string, fallback: T): Promise<T> {
    if (!this.db) return fallback;
    const [row] = await this.db
      .select()
      .from(systemConfig)
      .where(eq(systemConfig.key, key))
      .limit(1);
    return (row?.value as T) ?? fallback;
  }
  async setConfig(key: string, value: unknown, updatedByUserId: number) {
    const db = this.requireDb();
    await db
      .insert(systemConfig)
      .values({ key, value: value as never, updatedByUserId })
      .onConflictDoUpdate({
        target: systemConfig.key,
        set: { value: value as never, updatedByUserId, updatedAt: new Date() },
      });
  }

  /** Expose tables for transactional workflow services. */
  tables = {
    incidents, incidentEvents, signalRecommendations, approvals, timingPlans, auditLog,
  };
  or = or;
}
