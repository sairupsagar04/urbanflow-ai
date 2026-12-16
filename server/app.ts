import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express, type Request } from 'express';
import { rateLimit } from 'express-rate-limit';
import pino from 'pino';
import pinoHttp from 'pino-http';
import { randomUUID } from 'node:crypto';
import swaggerUi from 'swagger-ui-express';
import type { Env } from './config/env';
import type { DbHandle } from './db/client';
import { ApiError, asyncHandler, errorHandler, notFoundHandler } from './middleware/errors';
import { openApiSpec } from './routes/openapi';
import {
  analyticsSummarySchema,
  detectionRunSchema,
  explainSchema,
  importRecordsSchema,
  visionEstimateSchema,
} from './routes/schemas';
import { requireAuth, requireRole } from './middleware/auth';
import { Repositories } from './repositories';
import { WorkflowRepositories } from './repositories/workflow';
import { workflowRouter } from './routes/workflowRoutes';
import { AuthService } from './services/authService';
import { WorkflowService } from './services/workflowService';
import { FeedService } from './services/feedService';
import { Metrics } from './services/metrics';
import { AiService } from './services/aiService';
import { AnalyticsService } from './services/analyticsService';
import { CacheService } from './services/cache';

export interface AppDeps {
  env: Env;
  dbHandle: DbHandle | null;
  cache: CacheService;
  /** Inject for tests (PGlite-backed repositories). */
  repositories?: Repositories;
  workflowRepositories?: WorkflowRepositories;
}

/**
 * Express app factory — no listen(), no Vite — so tests drive it with
 * supertest and server/index.ts owns process concerns.
 *
 * Degraded-mode contract (also in OpenAPI):
 *  - Stateless analytics + frontend always work.
 *  - Persistence routes return 503 DATABASE_UNAVAILABLE without a DB.
 *  - Cache falls back to in-memory when Redis is absent/down.
 *  - /health = process alive. /ready = capability report (200 with
 *    degraded[] list; the app can still serve core traffic).
 */
export function createApp(deps: AppDeps): Express {
  const { env, dbHandle, cache } = deps;
  const repos = deps.repositories ?? new Repositories(dbHandle?.db ?? null);
  const workflowRepos =
    deps.workflowRepositories ?? new WorkflowRepositories(dbHandle?.db ?? null);
  const auth = new AuthService(env.JWT_SECRET, env.ACCESS_TOKEN_TTL_SEC, env.REFRESH_TOKEN_TTL_DAYS);
  const workflow = new WorkflowService(workflowRepos);
  const metrics = new Metrics();
  const feed = new FeedService({
    auth, repos: workflowRepos, workflow,
    dbConfigured: Boolean(dbHandle) || Boolean(deps.workflowRepositories),
    metrics,
  });
  const authed = requireAuth(auth, workflowRepos);
  const anyRole = requireRole('operator', 'engineer', 'admin');
  const analytics = new AnalyticsService(cache);
  const ai = new AiService(env.GEMINI_API_KEY);
  const logger = pino({ level: env.NODE_ENV === 'test' ? 'silent' : env.LOG_LEVEL });

  const app = express();
  app.disable('x-powered-by');
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => (req.headers['x-request-id'] as string) || randomUUID(),
      customProps: (req) => ({ requestId: (req as Request & { id?: string }).id }),
      autoLogging: { ignore: (req) => req.url === '/health' },
    }),
  );
  app.use((req, res, next) => {
    res.setHeader('x-request-id', String((req as Request & { id?: string }).id ?? ''));
    next();
  });
  app.use(
    cors({
      origin: (origin, cb) => {
        if (!origin || env.corsOrigins.includes(origin)) return cb(null, true);
        return cb(new ApiError(403, 'CORS_DENIED', `Origin ${origin} is not allowed`));
      },
    }),
  );
  app.use(express.json({ limit: '10mb' }));
  app.use(cookieParser());
  app.use(metrics.middleware());
  app.use(
    '/api',
    rateLimit({
      windowMs: env.RATE_LIMIT_WINDOW_MS,
      limit: env.RATE_LIMIT_MAX,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      handler: (_req, res) =>
        res.status(429).json({
          error: { code: 'RATE_LIMITED', message: 'Too many requests, slow down.' },
        }),
    }),
  );

  // ---- Health / readiness ----
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', system: 'UrbanFlow AI', timestamp: new Date().toISOString() });
  });
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', system: 'UrbanFlow AI', timestamp: new Date().toISOString() });
  });

  app.get(
    '/ready',
    asyncHandler(async (_req, res) => {
      const [dbOk, redisOk] = await Promise.all([
        dbHandle ? dbHandle.ping() : Promise.resolve(false),
        cache.ping(),
      ]);
      const degraded: string[] = [];
      if (!dbHandle) degraded.push('database:not-configured');
      else if (!dbOk) degraded.push('database:unreachable');
      if (!env.REDIS_URL) degraded.push('redis:not-configured (in-memory cache)');
      else if (!redisOk) degraded.push('redis:unreachable (in-memory cache)');
      if (!ai.configured) degraded.push('gemini:not-configured (optional)');
      res.json({
        status: degraded.length ? 'degraded' : 'ready',
        capabilities: {
          analytics: true,
          persistence: dbOk,
          cacheBackend: cache.stats().backend,
          aiEstimate: ai.configured,
        },
        degraded,
        cache: cache.stats(),
        timestamp: new Date().toISOString(),
      });
    }),
  );

  // ---- Prometheus metrics (scrape endpoint; restrict at network layer) ----
  app.get('/metrics', asyncHandler(async (_req, res) => {
    metrics.setWsClients(feed.clientCount);
    metrics.setCache(cache.stats());
    try {
      const open = (await workflowRepos.listIncidents()).filter((i) =>
        ['new', 'acknowledged', 'in_progress'].includes(i.status),
      );
      const counts: Record<string, number> = {};
      for (const i of open) counts[i.severity] = (counts[i.severity] ?? 0) + 1;
      metrics.setIncidents(counts);
    } catch {
      metrics.setIncidents({});
    }
    res.set('content-type', metrics.contentType).send(await metrics.render());
  }));

  // ---- OpenAPI ----
  app.get('/api/v1/openapi.json', (_req, res) => res.json(openApiSpec));
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec as never));

  const v1 = express.Router();

  // ---- Analytics (stateless, cache-aside) ----
  v1.post(
    '/analytics/summary',
    authed,
    anyRole,
    asyncHandler(async (req, res) => {
      const body = analyticsSummarySchema.parse(req.body);
      const summary = await analytics.summary(body.records as never);
      res.json({ ...summary, source: body.source, synthetic: body.source === 'demo' });
    }),
  );

  // ---- Intersections (persisted) ----
  v1.get(
    '/intersections',
    authed,
    anyRole,
    asyncHandler(async (_req, res) => {
      const rows = await repos.listIntersections();
      res.json({ intersections: rows, synthetic: rows.every((r) => r.isDemo) });
    }),
  );
  v1.get(
    '/intersections/:id',
    authed,
    anyRole,
    asyncHandler(async (req, res) => {
      const row = await repos.getIntersection(req.params.id);
      if (!row) throw new ApiError(404, 'NOT_FOUND', `Intersection ${req.params.id} not found`);
      res.json(row);
    }),
  );

  // ---- Detection runs (Phase 1 results, persisted) ----
  v1.post(
    '/detection-runs',
    authed,
    anyRole,
    asyncHandler(async (req, res) => {
      const body = detectionRunSchema.parse(req.body);
      if (body.intersectionId && !(await repos.intersectionExists(body.intersectionId))) {
        throw new ApiError(400, 'UNKNOWN_INTERSECTION', `Intersection ${body.intersectionId} does not exist`);
      }
      const row = await repos.createDetectionRun({
        intersectionId: body.intersectionId ?? null,
        approach: body.approach,
        modelName: body.modelName,
        executionProvider: body.executionProvider,
        confidenceThreshold: body.confidenceThreshold,
        lanes: body.lanes,
        counts: body.counts,
        totalVehicles: body.totalVehicles,
        pce: body.pce,
        density: body.density,
        greenTimeSec: body.greenTimeSec,
        inferenceMs: body.inferenceMs,
        imageName: body.imageName ?? null,
      });
      metrics.detectionInference.observe(
        { provider: body.executionProvider },
        body.inferenceMs / 1000,
      );
      await repos.appendAudit({
        actorUserId: req.user?.id,
        action: 'detection_run.created',
        entityType: 'detection_run',
        entityId: String(row.id),
        requestId: (req as Request & { id?: string }).id,
      });
      res.status(201).json(row);
    }),
  );
  v1.get(
    '/detection-runs',
    authed,
    anyRole,
    asyncHandler(async (req, res) => {
      const limit = Number(req.query.limit) || 50;
      res.json({ runs: await repos.listDetectionRuns(limit) });
    }),
  );

  // ---- Traffic record import (persist + invalidate analytics cache) ----
  v1.post(
    '/traffic-records/import',
    authed,
    anyRole,
    asyncHandler(async (req, res) => {
      const body = importRecordsSchema.parse(req.body);
      const now = new Date();
      const rows = body.records.map((r) => {
        const parsed = new Date(r.timestamp.includes('T') ? r.timestamp : `${now.toISOString().slice(0, 10)}T${r.timestamp}:00`);
        return {
          intersectionId: r.intersection_id,
          approach: r.approach,
          observedAt: Number.isNaN(parsed.getTime()) ? now : parsed,
          vehiclesPerMinute: r.vehicles_per_minute,
          lanes: r.lanes,
          speedLimitKmh: r.speed_limit,
          incident: r.incident,
          source: body.source,
        };
      });
      const inserted = await repos.importTrafficRecords(rows);
      await analytics.invalidate();
      await repos.appendAudit({
        actorUserId: req.user?.id,
        action: 'traffic_records.imported',
        entityType: 'traffic_records',
        details: { inserted, source: body.source },
        requestId: (req as Request & { id?: string }).id,
      });
      // Severe congestion in imported data auto-creates incidents.
      const incidents = await workflow.evaluateIncidents(
        body.records as never, req.user!, (req as Request & { id?: string }).id,
      );
      res.status(201).json({ inserted, source: body.source, cacheInvalidated: true, incidents });
    }),
  );

  // ---- AI (labelled secondary opinion) ----
  const visionEstimateHandler = asyncHandler(async (req, res) => {
      const body = visionEstimateSchema.parse(req.body);
      res.json(
        await ai.visionEstimate({
          north: body.northImage,
          south: body.southImage,
          east: body.eastImage,
          west: body.westImage,
        }),
      );
  });
  const explainHandler = asyncHandler(async (req, res) => {
    const body = explainSchema.parse(req.body);
    res.json(await ai.explain(body.recommendations, body.simResults));
  });
  v1.post('/ai/vision-estimate', authed, anyRole, visionEstimateHandler);
  v1.post('/ai/explain', authed, anyRole, explainHandler);

  v1.use(
    workflowRouter({
      auth, repos: workflowRepos, workflow,
      secureCookies: env.NODE_ENV === 'production',
    }),
  );
  app.use('/api/v1', v1);

  // Back-compat aliases for the Phase 1 frontend paths.
  app.post('/api/ai-vision-estimate', authed, anyRole, visionEstimateHandler);
  app.post('/api/ai-explain', authed, anyRole, explainHandler);

  // ---- Real-time feed control (Phase 4) ----
  const engineerUp = requireRole('engineer', 'admin');
  v1.get('/feed/status', authed, anyRole, (_req, res) => res.json(feed.status()));
  v1.post('/feed/start', authed, engineerUp, (req, res) => {
    feed.start(Number(req.body?.intervalMs) || undefined);
    res.json(feed.status());
  });
  v1.post('/feed/stop', authed, engineerUp, (_req, res) => {
    feed.stop();
    res.json(feed.status());
  });
  v1.post('/feed/surge', authed, engineerUp, (req, res) => {
    const ok = feed.surge(String(req.body?.intersectionId ?? ''), Number(req.body?.multiplier) || undefined);
    if (!ok) throw new ApiError(400, 'UNKNOWN_INTERSECTION', 'Unknown intersection for surge');
    res.json({ surged: req.body.intersectionId, status: feed.status() });
  });

  app.use('/api', notFoundHandler);
  app.use(errorHandler);
  app.locals.feed = feed;
  return app;
}
