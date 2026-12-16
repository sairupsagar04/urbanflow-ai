import { and, eq, isNull } from 'drizzle-orm';
import type { TrafficRecord } from '../../src/types';
import { detectBottlenecks } from '../../src/utils/trafficAnalytics';
import { ApiError } from '../middleware/errors';
import type { WorkflowRepositories } from '../repositories/workflow';
import type { AuthUser } from './authService';

const SLA_MINUTES: Record<string, number> = {
  critical: 30, high: 120, medium: 480, low: 1440,
};

const TRANSITIONS: Record<string, string[]> = {
  new: ['acknowledged'],
  acknowledged: ['in_progress', 'resolved'],
  in_progress: ['resolved'],
  resolved: ['closed', 'in_progress'],
  closed: [],
};

export class WorkflowService {
  constructor(private repos: WorkflowRepositories) {}

  /**
   * Auto-create incidents from bottleneck analysis. Severe congestion
   * or V/C >= threshold (system_config, default 1.0). Dedup: one open
   * incident per intersection+approach — re-evaluating refreshes
   * nothing and creates no duplicates.
   */
  async evaluateIncidents(
    records: TrafficRecord[],
    actor: AuthUser | null,
    requestId?: string,
  ): Promise<{ created: number; skippedExisting: number; threshold: number }> {
    const db = this.repos.requireDb();
    const threshold = await this.repos.getConfig<number>('incident_vc_threshold', 1.0);
    const { bottlenecks } = detectBottlenecks(records);
    const triggers = bottlenecks.filter(
      (b) => b.congestion_level === 'Severe' || b.vc_ratio >= threshold,
    );
    let created = 0;
    let skippedExisting = 0;
    const { incidents, incidentEvents } = this.repos.tables;

    for (const b of triggers) {
      const existing = await this.repos.findOpenIncident(b.intersection_id, b.approach);
      if (existing) {
        skippedExisting++;
        continue;
      }
      const severity =
        b.vc_ratio >= 1.3 ? 'critical' : b.vc_ratio >= 1.1 ? 'high' : b.vc_ratio >= threshold ? 'medium' : 'low';
      const evidence = {
        vcRatio: b.vc_ratio,
        congestionLevel: b.congestion_level,
        vehiclesPerMin: b.vehicles_per_min,
        capacityPerMin: b.capacity_per_min,
        queueGrowthRate: b.queue_growth_rate,
        avgDelaySec: b.avg_delay_sec,
        incidentFlag: b.incident,
        threshold,
        evaluatedAt: new Date().toISOString(),
      };
      const incident = await db.transaction(async (tx) => {
        const [row] = await tx
          .insert(incidents)
          .values({
            intersectionId: b.intersection_id,
            approach: b.approach,
            severity: severity as never,
            status: 'new',
            title: `${b.congestion_level} congestion at ${b.intersection_name} (${b.approach})`,
            evidence,
            slaDueAt: new Date(Date.now() + SLA_MINUTES[severity] * 60_000),
          })
          .returning();
        await tx.insert(incidentEvents).values({
          incidentId: row.id,
          actorUserId: actor?.id ?? null,
          type: 'created',
          message: `Auto-created: V/C ${b.vc_ratio.toFixed(2)} (${b.congestion_level}), threshold ${threshold}`,
          metadata: evidence,
        });
        await this.repos.auditTx(tx as never, {
          actorUserId: actor?.id ?? null,
          action: 'incident.created',
          entityType: 'incident',
          entityId: String(row.id),
          details: evidence,
          requestId,
        });
        return row;
      });
      created++;
      const notifyIds = await this.repos.userIdsByRole(['operator', 'engineer', 'admin']);
      await this.repos.notify(notifyIds, {
        type: 'incident.created',
        title: `New ${severity} incident: ${incident.title}`,
        body: `V/C ${b.vc_ratio.toFixed(2)}, SLA due ${incident.slaDueAt.toISOString()}`,
        entityType: 'incident',
        entityId: String(incident.id),
      });
    }
    return { created, skippedExisting, threshold };
  }

  async transitionIncident(
    id: number,
    to: string,
    actor: AuthUser,
    comment?: string,
    requestId?: string,
  ) {
    const db = this.repos.requireDb();
    const current = await this.repos.getIncident(id);
    if (!current) throw new ApiError(404, 'NOT_FOUND', `Incident ${id} not found`);
    const allowed = TRANSITIONS[current.status] ?? [];
    if (!allowed.includes(to)) {
      throw new ApiError(
        409,
        'INVALID_TRANSITION',
        `Incident cannot move ${current.status} -> ${to}. Allowed: ${allowed.join(', ') || 'none'}`,
      );
    }
    const { incidents, incidentEvents } = this.repos.tables;
    return db.transaction(async (tx) => {
      const [row] = await tx
        .update(incidents)
        .set({
          status: to as never,
          resolvedAt: to === 'resolved' ? new Date() : current.resolvedAt,
          updatedAt: new Date(),
        })
        .where(eq(incidents.id, id))
        .returning();
      await tx.insert(incidentEvents).values({
        incidentId: id,
        actorUserId: actor.id,
        type: 'transition',
        message: `${current.status} -> ${to}${comment ? `: ${comment}` : ''}`,
      });
      await this.repos.auditTx(tx as never, {
        actorUserId: actor.id,
        action: 'incident.transition',
        entityType: 'incident',
        entityId: String(id),
        details: { from: current.status, to, comment },
        requestId,
      });
      return row;
    });
  }

  async assignIncident(id: number, assigneeId: number, actor: AuthUser, requestId?: string) {
    const db = this.repos.requireDb();
    const assignee = await this.repos.findUserById(assigneeId);
    if (!assignee || !assignee.isActive) {
      throw new ApiError(400, 'UNKNOWN_ASSIGNEE', 'Assignee does not exist or is inactive');
    }
    const { incidents, incidentEvents } = this.repos.tables;
    const row = await db.transaction(async (tx) => {
      const [updated] = await tx
        .update(incidents)
        .set({ assignedToUserId: assigneeId, updatedAt: new Date() })
        .where(eq(incidents.id, id))
        .returning();
      if (!updated) throw new ApiError(404, 'NOT_FOUND', `Incident ${id} not found`);
      await tx.insert(incidentEvents).values({
        incidentId: id,
        actorUserId: actor.id,
        type: 'assignment',
        message: `Assigned to ${assignee.displayName} (${assignee.email})`,
      });
      await this.repos.auditTx(tx as never, {
        actorUserId: actor.id, action: 'incident.assigned', entityType: 'incident',
        entityId: String(id), details: { assigneeId }, requestId,
      });
      return updated;
    });
    await this.repos.notify([assigneeId], {
      type: 'incident.assigned',
      title: `Incident assigned to you: ${row.title}`,
      body: `Severity ${row.severity}, SLA due ${row.slaDueAt.toISOString()}`,
      entityType: 'incident', entityId: String(id),
    });
    return row;
  }

  async commentIncident(id: number, message: string, actor: AuthUser) {
    const db = this.repos.requireDb();
    const incident = await this.repos.getIncident(id);
    if (!incident) throw new ApiError(404, 'NOT_FOUND', `Incident ${id} not found`);
    const { incidentEvents } = this.repos.tables;
    const [event] = await db
      .insert(incidentEvents)
      .values({ incidentId: id, actorUserId: actor.id, type: 'comment', message })
      .returning();
    return event;
  }

  /**
   * SLA escalation, idempotent: the UPDATE only fires where
   * escalated_at IS NULL, so retries/concurrent runs cannot duplicate
   * notifications or audit entries.
   */
  async escalateBreached(now = new Date()): Promise<{ escalated: number }> {
    const db = this.repos.requireDb();
    const breached = await this.repos.breachedIncidents(now);
    const { incidents, incidentEvents } = this.repos.tables;
    let escalated = 0;
    for (const incident of breached) {
      const didEscalate = await db.transaction(async (tx) => {
        const updated = await tx
          .update(incidents)
          .set({ escalatedAt: now, updatedAt: now })
          .where(and(eq(incidents.id, incident.id), isNull(incidents.escalatedAt)))
          .returning();
        if (!updated.length) return false;
        await tx.insert(incidentEvents).values({
          incidentId: incident.id,
          type: 'escalation',
          message: `SLA breached (due ${incident.slaDueAt.toISOString()}), escalated to admin`,
        });
        await this.repos.auditTx(tx as never, {
          action: 'incident.escalated', entityType: 'incident',
          entityId: String(incident.id),
          details: { slaDueAt: incident.slaDueAt.toISOString() },
        });
        return true;
      });
      if (didEscalate) {
        escalated++;
        const ids = new Set(await this.repos.userIdsByRole(['admin']));
        if (incident.assignedToUserId) ids.add(incident.assignedToUserId);
        await this.repos.notify([...ids], {
          type: 'incident.sla_breach',
          title: `SLA breached: ${incident.title}`,
          body: `Was due ${incident.slaDueAt.toISOString()}`,
          entityType: 'incident', entityId: String(incident.id),
        });
      }
    }
    return { escalated };
  }

  // ---- Signal-change approval workflow ----
  async createRecommendation(
    input: {
      intersectionId: string; currentTiming: unknown; recommendedTiming: unknown;
      rationale: string; confidence?: string; syntheticInput?: boolean;
    },
    actor: AuthUser,
    requestId?: string,
  ) {
    const db = this.repos.requireDb();
    const { signalRecommendations } = this.repos.tables;
    return db.transaction(async (tx) => {
      const [row] = await tx
        .insert(signalRecommendations)
        .values({
          intersectionId: input.intersectionId,
          status: 'draft',
          currentTiming: input.currentTiming as never,
          recommendedTiming: input.recommendedTiming as never,
          rationale: input.rationale,
          confidence: input.confidence ?? 'Medium',
          syntheticInput: input.syntheticInput ?? true,
          createdByUserId: actor.id,
        })
        .returning();
      await this.repos.auditTx(tx as never, {
        actorUserId: actor.id, action: 'recommendation.created',
        entityType: 'signal_recommendation', entityId: String(row.id),
        details: { intersectionId: input.intersectionId, syntheticInput: row.syntheticInput },
        requestId,
      });
      return row;
    });
  }

  async submitRecommendation(id: number, actor: AuthUser, requestId?: string) {
    const db = this.repos.requireDb();
    const rec = await this.repos.getRecommendation(id);
    if (!rec) throw new ApiError(404, 'NOT_FOUND', `Recommendation ${id} not found`);
    if (rec.status !== 'draft') {
      throw new ApiError(409, 'INVALID_TRANSITION', `Only a draft can be submitted (now ${rec.status})`);
    }
    const { signalRecommendations, approvals } = this.repos.tables;
    const row = await db.transaction(async (tx) => {
      const [updated] = await tx
        .update(signalRecommendations)
        .set({ status: 'pending_approval', updatedAt: new Date() })
        .where(eq(signalRecommendations.id, id))
        .returning();
      await tx.insert(approvals).values({ recommendationId: id, requestedByUserId: actor.id });
      await this.repos.auditTx(tx as never, {
        actorUserId: actor.id, action: 'recommendation.submitted',
        entityType: 'signal_recommendation', entityId: String(id), requestId,
      });
      return updated;
    });
    const engineerIds = (await this.repos.userIdsByRole(['engineer', 'admin'])).filter(
      (uid) => uid !== rec.createdByUserId,
    );
    await this.repos.notify(engineerIds, {
      type: 'approval.requested',
      title: `Approval requested: signal change at ${rec.intersectionId}`,
      body: rec.rationale,
      entityType: 'signal_recommendation', entityId: String(id),
    });
    return row;
  }

  async decideRecommendation(
    id: number,
    decision: 'approved' | 'rejected',
    actor: AuthUser,
    comment?: string,
    requestId?: string,
  ) {
    const db = this.repos.requireDb();
    const rec = await this.repos.getRecommendation(id);
    if (!rec) throw new ApiError(404, 'NOT_FOUND', `Recommendation ${id} not found`);
    if (rec.status !== 'pending_approval') {
      throw new ApiError(409, 'INVALID_TRANSITION', `Only pending_approval can be decided (now ${rec.status})`);
    }
    // Segregation of duties, checked against DB-loaded actor (requireAuth
    // reloads the user row; JWT role claims are never trusted here).
    if (rec.createdByUserId === actor.id) {
      throw new ApiError(403, 'SELF_APPROVAL_FORBIDDEN', 'You cannot approve or reject your own draft');
    }
    const { signalRecommendations, approvals } = this.repos.tables;
    const row = await db.transaction(async (tx) => {
      const [updated] = await tx
        .update(signalRecommendations)
        .set({ status: decision, updatedAt: new Date() })
        .where(eq(signalRecommendations.id, id))
        .returning();
      const pending = rec.approvals.find((a) => !a.decision);
      if (pending) {
        await tx
          .update(approvals)
          .set({ decidedByUserId: actor.id, decision, comment, decidedAt: new Date() })
          .where(eq(approvals.id, pending.id));
      }
      await this.repos.auditTx(tx as never, {
        actorUserId: actor.id, action: `recommendation.${decision}`,
        entityType: 'signal_recommendation', entityId: String(id),
        details: { comment }, requestId,
      });
      return updated;
    });
    if (rec.createdByUserId) {
      await this.repos.notify([rec.createdByUserId], {
        type: `approval.${decision}`,
        title: `Signal change ${decision}: ${rec.intersectionId}`,
        body: comment ?? '',
        entityType: 'signal_recommendation', entityId: String(id),
      });
    }
    return row;
  }

  async applyRecommendation(id: number, actor: AuthUser, requestId?: string) {
    const db = this.repos.requireDb();
    const rec = await this.repos.getRecommendation(id);
    if (!rec) throw new ApiError(404, 'NOT_FOUND', `Recommendation ${id} not found`);
    if (rec.status !== 'approved') {
      throw new ApiError(
        409, 'NOT_APPROVED',
        `A timing change cannot be applied without approval (now ${rec.status})`,
      );
    }
    const before = await this.repos.getTimingPlan(rec.intersectionId);
    const { signalRecommendations, timingPlans } = this.repos.tables;
    return db.transaction(async (tx) => {
      await tx
        .insert(timingPlans)
        .values({
          intersectionId: rec.intersectionId,
          timing: rec.recommendedTiming as never,
          sourceRecommendationId: id,
          appliedByUserId: actor.id,
        })
        .onConflictDoUpdate({
          target: timingPlans.intersectionId,
          set: {
            timing: rec.recommendedTiming as never,
            sourceRecommendationId: id,
            appliedByUserId: actor.id,
            appliedAt: new Date(),
          },
        });
      const [updated] = await tx
        .update(signalRecommendations)
        .set({ status: 'applied', updatedAt: new Date() })
        .where(eq(signalRecommendations.id, id))
        .returning();
      await this.repos.auditTx(tx as never, {
        actorUserId: actor.id, action: 'recommendation.applied',
        entityType: 'signal_recommendation', entityId: String(id),
        details: {
          intersectionId: rec.intersectionId,
          before: before?.timing ?? rec.currentTiming,
          after: rec.recommendedTiming,
          rationale: rec.rationale,
        },
        requestId,
      });
      return updated;
    });
  }
}
