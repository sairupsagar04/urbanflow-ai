import express, { type Request, type Response } from 'express';
import { requireAuth, requireRole } from '../middleware/auth';
import { ApiError, asyncHandler } from '../middleware/errors';
import type { WorkflowRepositories } from '../repositories/workflow';
import { AuthService, REFRESH_COOKIE, type AuthUser } from '../services/authService';
import type { WorkflowService } from '../services/workflowService';
import {
  configSchema,
  createRecommendationSchema,
  createUserSchema,
  decisionSchema,
  evaluateIncidentsSchema,
  incidentAssignSchema,
  incidentCommentSchema,
  incidentTransitionSchema,
  loginSchema,
  updateUserSchema,
} from './schemas';

const requestId = (req: Request) => (req as Request & { id?: string }).id;
const publicUser = (u: { id: number; email: string; displayName: string; role: string }) => ({
  id: u.id, email: u.email, displayName: u.displayName, role: u.role,
});

function setRefreshCookie(res: Response, token: string, days: number, secure: boolean) {
  res.cookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/api/v1/auth',
    maxAge: days * 86_400_000,
  });
}

/**
 * Phase 3 routes: auth, incidents, recommendations/approvals,
 * notifications, audit, admin users/config.
 * Role matrix (enforced here, server-side, on every route):
 *  operator: view, upload/import, detection runs, acknowledge/work incidents, comment
 *  engineer: operator + create/submit/decide/apply signal changes
 *  admin:    engineer + user management, system config, audit viewer
 */
export function workflowRouter(deps: {
  auth: AuthService;
  repos: WorkflowRepositories;
  workflow: WorkflowService;
  secureCookies: boolean;
}): express.Router {
  const { auth, repos, workflow, secureCookies } = deps;
  const router = express.Router();
  const authed = requireAuth(auth, repos);
  const anyRole = requireRole('operator', 'engineer', 'admin');
  const engineerUp = requireRole('engineer', 'admin');
  const adminOnly = requireRole('admin');

  async function issueTokens(res: Response, user: AuthUser, familyId?: string) {
    const refresh = auth.newRefreshToken();
    const stored = await repos.storeRefreshToken({
      userId: user.id,
      familyId: familyId ?? refresh.familyId,
      tokenHash: refresh.tokenHash,
      expiresAt: refresh.expiresAt,
    });
    setRefreshCookie(res, refresh.token, auth.refreshTtlDays, secureCookies);
    return { accessToken: await auth.signAccessToken(user), storedId: stored.id };
  }

  // ---- Auth ----
  router.post(
    '/auth/login',
    asyncHandler(async (req, res) => {
      const body = loginSchema.parse(req.body);
      const user = await repos.findUserByEmail(body.email.toLowerCase());
      // Same error for unknown email / bad password / inactive: no enumeration.
      if (!user || !user.isActive || !(await auth.verifyPassword(body.password, user.passwordHash))) {
        throw new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
      }
      const authUser: AuthUser = {
        id: user.id, email: user.email, displayName: user.displayName,
        role: user.role as AuthUser['role'],
      };
      const { accessToken } = await issueTokens(res, authUser);
      const db = repos.requireDb();
      await repos.auditTx(db, {
        actorUserId: user.id, action: 'auth.login', entityType: 'user',
        entityId: String(user.id), requestId: requestId(req),
      });
      res.json({ accessToken, user: publicUser(user) });
    }),
  );

  router.post(
    '/auth/refresh',
    asyncHandler(async (req, res) => {
      const token = (req as Request & { cookies?: Record<string, string> }).cookies?.[REFRESH_COOKIE];
      if (!token) throw new ApiError(401, 'UNAUTHENTICATED', 'No refresh token');
      const stored = await repos.findRefreshToken(AuthService.hashToken(token));
      if (!stored) throw new ApiError(401, 'UNAUTHENTICATED', 'Invalid refresh token');
      if (stored.revokedAt) {
        // Reuse of a rotated token: possible theft. Revoke the family.
        await repos.revokeRefreshFamily(stored.familyId);
        const db = repos.requireDb();
        await repos.auditTx(db, {
          actorUserId: stored.userId, action: 'auth.refresh_reuse_detected',
          entityType: 'user', entityId: String(stored.userId), requestId: requestId(req),
        });
        throw new ApiError(401, 'REFRESH_REUSE_DETECTED', 'Refresh token reuse detected; session revoked');
      }
      if (stored.expiresAt < new Date()) {
        throw new ApiError(401, 'UNAUTHENTICATED', 'Refresh token expired');
      }
      const user = await repos.findUserById(stored.userId);
      if (!user || !user.isActive) throw new ApiError(401, 'UNAUTHENTICATED', 'User inactive');
      const authUser: AuthUser = {
        id: user.id, email: user.email, displayName: user.displayName,
        role: user.role as AuthUser['role'],
      };
      const { accessToken, storedId } = await issueTokens(res, authUser, stored.familyId);
      await repos.revokeRefreshToken(stored.id, storedId);
      res.json({ accessToken, user: publicUser(user) });
    }),
  );

  router.post(
    '/auth/logout',
    asyncHandler(async (req, res) => {
      const token = (req as Request & { cookies?: Record<string, string> }).cookies?.[REFRESH_COOKIE];
      if (token) {
        const stored = await repos.findRefreshToken(AuthService.hashToken(token));
        if (stored) await repos.revokeRefreshFamily(stored.familyId);
      }
      res.clearCookie(REFRESH_COOKIE, { path: '/api/v1/auth' });
      res.json({ ok: true });
    }),
  );

  router.get('/auth/me', authed, (req, res) => res.json({ user: req.user }));

  // ---- Incidents ----
  router.get('/incidents', authed, anyRole, asyncHandler(async (req, res) => {
    res.json({ incidents: await repos.listIncidents(req.query.status as string | undefined) });
  }));
  router.post('/incidents/evaluate', authed, anyRole, asyncHandler(async (req, res) => {
    const body = evaluateIncidentsSchema.parse(req.body);
    res.json(await workflow.evaluateIncidents(body.records as never, req.user!, requestId(req)));
  }));
  router.post('/incidents/escalate-check', authed, engineerUp, asyncHandler(async (_req, res) => {
    res.json(await workflow.escalateBreached());
  }));
  router.get('/incidents/:id', authed, anyRole, asyncHandler(async (req, res) => {
    const incident = await repos.getIncident(Number(req.params.id));
    if (!incident) throw new ApiError(404, 'NOT_FOUND', 'Incident not found');
    res.json(incident);
  }));
  router.post('/incidents/:id/transition', authed, anyRole, asyncHandler(async (req, res) => {
    const body = incidentTransitionSchema.parse(req.body);
    res.json(await workflow.transitionIncident(Number(req.params.id), body.to, req.user!, body.comment, requestId(req)));
  }));
  router.post('/incidents/:id/assign', authed, engineerUp, asyncHandler(async (req, res) => {
    const body = incidentAssignSchema.parse(req.body);
    res.json(await workflow.assignIncident(Number(req.params.id), body.assigneeId, req.user!, requestId(req)));
  }));
  router.post('/incidents/:id/comments', authed, anyRole, asyncHandler(async (req, res) => {
    const body = incidentCommentSchema.parse(req.body);
    res.status(201).json(await workflow.commentIncident(Number(req.params.id), body.message, req.user!));
  }));

  // ---- Signal-change recommendations / approvals ----
  router.get('/recommendations', authed, anyRole, asyncHandler(async (req, res) => {
    res.json({ recommendations: await repos.listRecommendations(req.query.status as string | undefined) });
  }));
  router.post('/recommendations', authed, engineerUp, asyncHandler(async (req, res) => {
    const body = createRecommendationSchema.parse(req.body);
    res.status(201).json(await workflow.createRecommendation(body, req.user!, requestId(req)));
  }));
  router.get('/recommendations/:id', authed, anyRole, asyncHandler(async (req, res) => {
    const rec = await repos.getRecommendation(Number(req.params.id));
    if (!rec) throw new ApiError(404, 'NOT_FOUND', 'Recommendation not found');
    res.json(rec);
  }));
  router.post('/recommendations/:id/submit', authed, engineerUp, asyncHandler(async (req, res) => {
    res.json(await workflow.submitRecommendation(Number(req.params.id), req.user!, requestId(req)));
  }));
  router.post('/recommendations/:id/approve', authed, engineerUp, asyncHandler(async (req, res) => {
    const body = decisionSchema.parse(req.body ?? {});
    res.json(await workflow.decideRecommendation(Number(req.params.id), 'approved', req.user!, body.comment, requestId(req)));
  }));
  router.post('/recommendations/:id/reject', authed, engineerUp, asyncHandler(async (req, res) => {
    const body = decisionSchema.parse(req.body ?? {});
    res.json(await workflow.decideRecommendation(Number(req.params.id), 'rejected', req.user!, body.comment, requestId(req)));
  }));
  router.post('/recommendations/:id/apply', authed, engineerUp, asyncHandler(async (req, res) => {
    res.json(await workflow.applyRecommendation(Number(req.params.id), req.user!, requestId(req)));
  }));
  router.get('/timing-plans/:intersectionId', authed, anyRole, asyncHandler(async (req, res) => {
    const plan = await repos.getTimingPlan(req.params.intersectionId);
    if (!plan) throw new ApiError(404, 'NOT_FOUND', 'No applied timing plan for this intersection');
    res.json(plan);
  }));

  // ---- Notifications ----
  router.get('/notifications', authed, anyRole, asyncHandler(async (req, res) => {
    const rows = await repos.listNotifications(req.user!.id);
    res.json({ notifications: rows, unread: rows.filter((n) => !n.readAt).length });
  }));
  router.post('/notifications/:id/read', authed, anyRole, asyncHandler(async (req, res) => {
    const row = await repos.markNotificationRead(req.user!.id, Number(req.params.id));
    if (!row) throw new ApiError(404, 'NOT_FOUND', 'Notification not found');
    res.json(row);
  }));

  // ---- Admin: audit, users, config ----
  router.get('/audit-log', authed, adminOnly, asyncHandler(async (req, res) => {
    res.json({
      entries: await repos.listAudit({
        action: req.query.action as string | undefined,
        entityType: req.query.entityType as string | undefined,
        actorUserId: req.query.actorUserId ? Number(req.query.actorUserId) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      }),
    });
  }));
  router.get('/users', authed, adminOnly, asyncHandler(async (_req, res) => {
    res.json({ users: await repos.listUsers() });
  }));
  router.post('/users', authed, adminOnly, asyncHandler(async (req, res) => {
    const body = createUserSchema.parse(req.body);
    if (await repos.findUserByEmail(body.email.toLowerCase())) {
      throw new ApiError(409, 'EMAIL_TAKEN', 'A user with this email already exists');
    }
    const user = await repos.createUser({
      email: body.email.toLowerCase(), displayName: body.displayName, role: body.role,
      passwordHash: await auth.hashPassword(body.password),
    });
    const db = repos.requireDb();
    await repos.auditTx(db, {
      actorUserId: req.user!.id, action: 'user.created', entityType: 'user',
      entityId: String(user.id), details: { email: user.email, role: user.role },
      requestId: requestId(req),
    });
    res.status(201).json(publicUser(user));
  }));
  router.patch('/users/:id', authed, adminOnly, asyncHandler(async (req, res) => {
    const body = updateUserSchema.parse(req.body);
    const user = await repos.updateUser(Number(req.params.id), body);
    if (!user) throw new ApiError(404, 'NOT_FOUND', 'User not found');
    const db = repos.requireDb();
    await repos.auditTx(db, {
      actorUserId: req.user!.id, action: 'user.updated', entityType: 'user',
      entityId: String(user.id), details: body, requestId: requestId(req),
    });
    res.json(publicUser(user));
  }));
  router.get('/config', authed, anyRole, asyncHandler(async (_req, res) => {
    res.json({ incidentVcThreshold: await repos.getConfig('incident_vc_threshold', 1.0) });
  }));
  router.patch('/config', authed, adminOnly, asyncHandler(async (req, res) => {
    const body = configSchema.parse(req.body);
    await repos.setConfig('incident_vc_threshold', body.incidentVcThreshold, req.user!.id);
    const db = repos.requireDb();
    await repos.auditTx(db, {
      actorUserId: req.user!.id, action: 'config.updated', entityType: 'system_config',
      entityId: 'incident_vc_threshold', details: body, requestId: requestId(req),
    });
    res.json(body);
  }));

  return router;
}
