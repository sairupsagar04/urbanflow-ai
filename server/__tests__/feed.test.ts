import { createServer, type Server } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createApp } from '../app';
import { loadEnv } from '../config/env';
import * as schema from '../db/schema';
import { DEMO_PASSWORD, seedDemoIntersections, seedDemoUsers } from '../db/seedData';
import { Repositories } from '../repositories';
import { WorkflowRepositories } from '../repositories/workflow';
import { CacheService } from '../services/cache';
import {
  TelemetrySimulator,
  timeOfDayFactor,
} from '../services/telemetrySimulator';

describe('telemetry simulator', () => {
  it('peak pattern: morning/evening higher than midday trough', () => {
    expect(timeOfDayFactor(8.5)).toBeGreaterThan(timeOfDayFactor(13));
    expect(timeOfDayFactor(18.5)).toBeGreaterThan(timeOfDayFactor(3));
  });
  it('deterministic with seed; 24 approaches; labelled simulated', () => {
    const a = new TelemetrySimulator({ seed: 42 });
    const b = new TelemetrySimulator({ seed: 42 });
    const t1 = a.next();
    const t2 = b.next();
    expect(t1.simulated).toBe(true);
    expect(t1.approaches).toHaveLength(24);
    expect(t1.approaches.map((x) => x.vehiclesPerMinute)).toEqual(
      t2.approaches.map((x) => x.vehiclesPerMinute),
    );
  });
  it('surge raises V/C at the target junction', () => {
    const sim = new TelemetrySimulator({ seed: 7 });
    for (let i = 0; i < 5; i++) sim.next();
    const before = sim.next().approaches.filter((a) => a.intersectionId === 'HYD-INT-01');
    sim.surge('HYD-INT-01', 2.4);
    let after = before;
    for (let i = 0; i < 6; i++) {
      after = sim.next().approaches.filter((a) => a.intersectionId === 'HYD-INT-01');
    }
    const avg = (xs: typeof before) => xs.reduce((s, x) => s + x.vcRatio, 0) / xs.length;
    expect(avg(after)).toBeGreaterThan(avg(before) + 0.3);
    expect(Math.max(...after.map((x) => x.vcRatio))).toBeGreaterThan(1.0);
  });
});

describe('websocket feed', () => {
  const env = loadEnv({ NODE_ENV: 'test' } as NodeJS.ProcessEnv);
  const cache = new CacheService(undefined, 300);
  let client: PGlite;
  let server: Server;
  let app: ReturnType<typeof createApp>;
  let port: number;
  let engineerToken = '';
  let operatorToken = '';

  beforeAll(async () => {
    client = new PGlite();
    const db = drizzle(client, { schema });
    const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../db/migrations');
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
      for (const stmt of readFileSync(path.join(dir, file), 'utf8').split('--> statement-breakpoint')) {
        if (stmt.trim()) await client.exec(stmt);
      }
    }
    await seedDemoIntersections(db as never);
    await seedDemoUsers(db as never);
    app = createApp({
      env, dbHandle: null, cache,
      repositories: new Repositories(db as never),
      workflowRepositories: new WorkflowRepositories(db as never),
    });
    server = createServer(app);
    app.locals.feed.attach(server);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    port = (server.address() as { port: number }).port;
    const login = async (email: string) =>
      (await request(app).post('/api/v1/auth/login').send({ email, password: DEMO_PASSWORD }))
        .body.accessToken as string;
    engineerToken = await login('engineer@urbanflow.demo');
    operatorToken = await login('operator@urbanflow.demo');
  }, 90_000);

  afterAll(async () => {
    app.locals.feed.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await cache.close();
    await client.close();
  });

  function connect(token: string): Promise<{ ws: WebSocket; messages: any[] }> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/api/v1/feed`);
      const messages: any[] = [];
      ws.on('message', (raw) => messages.push(JSON.parse(raw.toString())));
      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'auth', token }));
        setTimeout(() => resolve({ ws, messages }), 300);
      });
      ws.on('error', reject);
    });
  }

  it('rejects unauthenticated control; operator cannot start feed', async () => {
    const { ws, messages } = await connect(operatorToken);
    ws.send(JSON.stringify({ type: 'control', action: 'start', intervalMs: 500 }));
    await new Promise((r) => setTimeout(r, 400));
    expect(messages.some((m) => m.type === 'error')).toBe(true);
    ws.close();
  });

  it('engineer starts feed, ticks stream, surge creates incident, stop freezes', async () => {
    const { ws, messages } = await connect(engineerToken);
    expect(messages.some((m) => m.type === 'auth_ok')).toBe(true);
    ws.send(JSON.stringify({ type: 'control', action: 'start', intervalMs: 500 }));
    await new Promise((r) => setTimeout(r, 1600));
    const ticks = messages.filter((m) => m.type === 'telemetry');
    expect(ticks.length).toBeGreaterThanOrEqual(2);
    expect(ticks[0].simulated).toBe(true);
    expect(ticks[0].approaches).toHaveLength(24);

    ws.send(JSON.stringify({ type: 'control', action: 'surge', intersectionId: 'HYD-INT-01', multiplier: 2.6 }));
    // Incident evaluation is throttled to 10s; force via emit loop time:
    // wait for breach ticks, then check incidents API after eval window.
    await new Promise((r) => setTimeout(r, 11_000));
    const incidents = await request(app)
      .get('/api/v1/incidents')
      .set('Authorization', `Bearer ${engineerToken}`);
    expect(incidents.body.incidents.length).toBeGreaterThan(0);

    ws.send(JSON.stringify({ type: 'control', action: 'stop' }));
    await new Promise((r) => setTimeout(r, 300));
    const countAtStop = messages.filter((m) => m.type === 'telemetry').length;
    await new Promise((r) => setTimeout(r, 1200));
    expect(messages.filter((m) => m.type === 'telemetry').length).toBe(countAtStop);
    ws.close();
  }, 30_000);

  it('feed status endpoint reports state', async () => {
    const res = await request(app)
      .get('/api/v1/feed/status')
      .set('Authorization', `Bearer ${operatorToken}`);
    expect(res.status).toBe(200);
    expect(res.body.simulated).toBe(true);
    expect(res.body.running).toBe(false);
  });
});
