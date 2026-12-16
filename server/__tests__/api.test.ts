import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateHyderabadDemoData } from '../../src/data/demoDataset';
import { createApp } from '../app';
import { loadEnv } from '../config/env';
import * as schema from '../db/schema';
import { DEMO_PASSWORD, seedDemoIntersections, seedDemoUsers } from '../db/seedData';
import { WorkflowRepositories } from '../repositories/workflow';
import { Repositories } from '../repositories';
import { CacheService } from '../services/cache';

const records = generateHyderabadDemoData().slice(0, 96);
const env = loadEnv({ NODE_ENV: 'test' } as NodeJS.ProcessEnv);

describe('degraded mode (no Postgres, no Redis)', () => {
  const cache = new CacheService(undefined, 300);
  const app = createApp({ env, dbHandle: null, cache });
  afterAll(() => cache.close());

  it('health and ready report capabilities honestly', async () => {
    const health = await request(app).get('/health');
    expect(health.status).toBe(200);
    const ready = await request(app).get('/ready');
    expect(ready.status).toBe(200);
    expect(ready.body.status).toBe('degraded');
    expect(ready.body.capabilities.analytics).toBe(true);
    expect(ready.body.capabilities.persistence).toBe(false);
    expect(ready.body.degraded.join(' ')).toContain('database:not-configured');
  });

  it('protected routes require auth; login 503s without a database', async () => {
    const anon = await request(app)
      .post('/api/v1/analytics/summary')
      .send({ records, source: 'demo' });
    expect(anon.status).toBe(401);
    expect(anon.body.error.code).toBe('UNAUTHENTICATED');
    expect(anon.headers['x-request-id']).toBeTruthy();

    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'operator@urbanflow.demo', password: DEMO_PASSWORD });
    expect(login.status).toBe(503);
    expect(login.body.error.code).toBe('DATABASE_UNAVAILABLE');
  });

  it('openapi document lists the routes', async () => {
    const res = await request(app).get('/api/v1/openapi.json');
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.paths)).toContain('/api/v1/analytics/summary');
    expect(Object.keys(res.body.paths)).toContain('/api/v1/detection-runs');
  });

  it('unknown API route is a JSON 404', async () => {
    const res = await request(app).get('/api/v1/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});

describe('with Postgres (PGlite, real SQL) + seeded demo data', () => {
  let client: PGlite;
  let app: ReturnType<typeof createApp>;
  let token = '';
  const cache = new CacheService(undefined, 300);

  beforeAll(async () => {
    client = new PGlite();
    const db = drizzle(client, { schema });
    const migrationsDir = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      '../db/migrations',
    );
    for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) {
      const sqlText = readFileSync(path.join(migrationsDir, file), 'utf8');
      for (const statement of sqlText.split('--> statement-breakpoint')) {
        if (statement.trim()) await client.exec(statement);
      }
    }
    await seedDemoIntersections(db as never);
    // Idempotent: second seed must not duplicate.
    await seedDemoIntersections(db as never);
    await seedDemoUsers(db as never);
    app = createApp({
      env,
      dbHandle: null,
      cache,
      repositories: new Repositories(db as never),
      workflowRepositories: new WorkflowRepositories(db as never),
    });
    const login = await request(app)
      .post('/api/v1/auth/login')
      .set('Authorization', `Bearer ${token}`)
      .send({ email: 'engineer@urbanflow.demo', password: DEMO_PASSWORD });
    expect(login.status).toBe(200);
    token = login.body.accessToken;
  }, 60_000);

  afterAll(async () => {
    await cache.close();
    await client.close();
  });

  it('lists 6 seeded demo intersections with approaches', async () => {
    const res = await request(app).get('/api/v1/intersections').set('Authorization', `Bearer ${token}`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.intersections).toHaveLength(6);
    expect(res.body.synthetic).toBe(true);
    expect(res.body.intersections[0].approaches).toHaveLength(4);
  });

  it('persists a detection run and lists it back', async () => {
    const created = await request(app)
      .post('/api/v1/detection-runs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        intersectionId: 'HYD-INT-01',
        approach: 'north',
        executionProvider: 'wasm',
        confidenceThreshold: 0.35,
        lanes: 3,
        counts: { car: 7 },
        totalVehicles: 7,
        pce: 7,
        density: 0.233,
        greenTimeSec: 22,
        inferenceMs: 512,
        imageName: 'madhapur-congestion.jpg',
      });
    expect(created.status).toBe(201);
    expect(created.body.id).toBeGreaterThan(0);

    const listed = await request(app).get('/api/v1/detection-runs').set('Authorization', `Bearer ${token}`)
      .set('Authorization', `Bearer ${token}`);
    expect(listed.body.runs).toHaveLength(1);
    expect(listed.body.runs[0].counts).toEqual({ car: 7 });
  });

  it('rejects detection run for unknown intersection', async () => {
    const res = await request(app)
      .post('/api/v1/detection-runs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        intersectionId: 'NOPE-99',
        approach: 'north',
        executionProvider: 'wasm',
        confidenceThreshold: 0.35,
        lanes: 3,
        counts: {},
        totalVehicles: 0,
        pce: 0,
        density: 0,
        greenTimeSec: 10,
        inferenceMs: 100,
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('UNKNOWN_INTERSECTION');
  });

  it('imports traffic records and invalidates analytics cache', async () => {
    await request(app).post('/api/v1/analytics/summary')
      .set('Authorization', `Bearer ${token}`).send({ records, source: 'demo' });
    const imported = await request(app)
      .post('/api/v1/traffic-records/import')
      .set('Authorization', `Bearer ${token}`)
      .send({ records, source: 'demo' });
    expect(imported.status).toBe(201);
    expect(imported.body.inserted).toBe(records.length);
    expect(imported.body.cacheInvalidated).toBe(true);

    const after = await request(app)
      .post('/api/v1/analytics/summary')
      .set('Authorization', `Bearer ${token}`)
      .send({ records, source: 'demo' });
    expect(after.body.cache).toBe('miss');
  });
});
