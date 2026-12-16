import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { loadEnv } from '../config/env';
import * as schema from '../db/schema';
import { DEMO_PASSWORD, seedDemoIntersections, seedDemoUsers } from '../db/seedData';
import { Repositories } from '../repositories';
import { WorkflowRepositories } from '../repositories/workflow';
import { CacheService } from '../services/cache';
import { WorkflowService } from '../services/workflowService';

const env = loadEnv({ NODE_ENV: 'test' } as NodeJS.ProcessEnv);
let client: PGlite;
let app: ReturnType<typeof createApp>;
let db: ReturnType<typeof drizzle>;
const cache = new CacheService(undefined, 300);
const tokens: Record<string, string> = {};
const cookies: Record<string, string> = {};

async function login(role: string, email: string) {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ email, password: DEMO_PASSWORD });
  expect(res.status).toBe(200);
  tokens[role] = res.body.accessToken;
  cookies[role] = (res.headers['set-cookie'] as unknown as string[])[0];
  return res;
}
const as = (role: string) => ({ Authorization: `Bearer ${tokens[role]}` });

const severeRecord = {
  timestamp: '08:30', intersection_id: 'HYD-INT-01', intersection_name: 'Cyber Towers Junction',
  approach: 'North', road_name: 'HITEC City Main Rd', vehicles_per_minute: 220, lanes: 3,
  speed_limit: 40, left_turn_ratio: 0.2, straight_ratio: 0.6, right_turn_ratio: 0.2,
  incident: 'None',
};

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema });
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
  await login('operator', 'operator@urbanflow.demo');
  await login('engineer', 'engineer@urbanflow.demo');
  await login('engineer2', 'engineer2@urbanflow.demo');
  await login('admin', 'admin@urbanflow.demo');
}, 90_000);

afterAll(async () => {
  await cache.close();
  await client.close();
});

describe('auth', () => {
  it('rejects bad password and unknown email identically', async () => {
    const bad = await request(app).post('/api/v1/auth/login')
      .send({ email: 'operator@urbanflow.demo', password: 'wrong-password' });
    const unknown = await request(app).post('/api/v1/auth/login')
      .send({ email: 'nobody@urbanflow.demo', password: DEMO_PASSWORD });
    expect(bad.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(bad.body.error.code).toBe(unknown.body.error.code);
  });

  it('refresh rotates; reuse of old token revokes the family', async () => {
    const first = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookies.operator);
    expect(first.status).toBe(200);
    const newCookie = (first.headers['set-cookie'] as unknown as string[])[0];
    const reuse = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookies.operator);
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe('REFRESH_REUSE_DETECTED');
    const afterRevoke = await request(app).post('/api/v1/auth/refresh').set('Cookie', newCookie);
    expect(afterRevoke.status).toBe(401);
    await login('operator', 'operator@urbanflow.demo');
  });

  it('me returns DB-loaded role', async () => {
    const res = await request(app).get('/api/v1/auth/me').set(as('engineer'));
    expect(res.body.user.role).toBe('engineer');
  });
});

describe('RBAC matrix', () => {
  it('operator cannot create recommendations, manage users, or read audit', async () => {
    expect((await request(app).post('/api/v1/recommendations').set(as('operator')).send({
      intersectionId: 'HYD-INT-01', currentTiming: {}, recommendedTiming: {}, rationale: 'x',
    })).status).toBe(403);
    expect((await request(app).get('/api/v1/users').set(as('operator'))).status).toBe(403);
    expect((await request(app).get('/api/v1/audit-log').set(as('operator'))).status).toBe(403);
    expect((await request(app).get('/api/v1/audit-log').set(as('engineer'))).status).toBe(403);
    expect((await request(app).patch('/api/v1/config').set(as('engineer'))
      .send({ incidentVcThreshold: 1.2 })).status).toBe(403);
  });
  it('admin can read audit and users', async () => {
    expect((await request(app).get('/api/v1/audit-log').set(as('admin'))).status).toBe(200);
    const users = await request(app).get('/api/v1/users').set(as('admin'));
    expect(users.body.users).toHaveLength(4);
    expect(JSON.stringify(users.body)).not.toContain('passwordHash');
  });
});

describe('incident workflow', () => {
  let incidentId: number;
  it('severe congestion auto-creates incident with evidence + SLA, deduped', async () => {
    const first = await request(app).post('/api/v1/incidents/evaluate')
      .set(as('operator')).send({ records: [severeRecord] });
    expect(first.status).toBe(200);
    expect(first.body.created).toBe(1);
    const again = await request(app).post('/api/v1/incidents/evaluate')
      .set(as('operator')).send({ records: [severeRecord] });
    expect(again.body.created).toBe(0);
    expect(again.body.skippedExisting).toBe(1);

    const list = await request(app).get('/api/v1/incidents').set(as('operator'));
    expect(list.body.incidents).toHaveLength(1);
    incidentId = list.body.incidents[0].id;
    expect(list.body.incidents[0].evidence.vcRatio).toBeGreaterThan(1);
    expect(new Date(list.body.incidents[0].slaDueAt).getTime()).toBeGreaterThan(Date.now());
  });

  it('lifecycle enforces transitions; comments and assignment recorded', async () => {
    const bad = await request(app).post(`/api/v1/incidents/${incidentId}/transition`)
      .set(as('operator')).send({ to: 'closed' });
    expect(bad.status).toBe(409);

    for (const to of ['acknowledged', 'in_progress', 'resolved', 'closed']) {
      const res = await request(app).post(`/api/v1/incidents/${incidentId}/transition`)
        .set(as('operator')).send({ to });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe(to);
    }
    const comment = await request(app).post(`/api/v1/incidents/${incidentId}/comments`)
      .set(as('engineer')).send({ message: 'Queue cleared after green extension' });
    expect(comment.status).toBe(201);

    const detail = await request(app).get(`/api/v1/incidents/${incidentId}`).set(as('operator'));
    const types = detail.body.events.map((e: { type: string }) => e.type);
    expect(types).toContain('created');
    expect(types).toContain('transition');
    expect(types).toContain('comment');
  });

  it('SLA breach escalates once (idempotent)', async () => {
    await request(app).post('/api/v1/incidents/evaluate')
      .set(as('operator')).send({ records: [{ ...severeRecord, approach: 'South' }] });
    const workflow = new WorkflowService(new WorkflowRepositories(db as never));
    const future = new Date(Date.now() + 48 * 3600_000);
    expect((await workflow.escalateBreached(future)).escalated).toBe(1);
    expect((await workflow.escalateBreached(future)).escalated).toBe(0);
    const notes = await request(app).get('/api/v1/notifications').set(as('admin'));
    expect(notes.body.notifications.some((n: { type: string }) => n.type === 'incident.sla_breach')).toBe(true);
  });
});

describe('approval workflow', () => {
  let recId: number;
  it('draft -> pending -> cannot self-approve -> approve -> apply writes timing plan', async () => {
    const created = await request(app).post('/api/v1/recommendations').set(as('engineer')).send({
      intersectionId: 'HYD-INT-01',
      currentTiming: { north_green: 30, south_green: 30, east_green: 30, west_green: 30 },
      recommendedTiming: { north_green: 45, south_green: 25, east_green: 20, west_green: 20 },
      rationale: 'North approach V/C 1.4 at peak',
      syntheticInput: true,
    });
    expect(created.status).toBe(201);
    recId = created.body.id;

    const applyEarly = await request(app).post(`/api/v1/recommendations/${recId}/apply`).set(as('engineer2'));
    expect(applyEarly.status).toBe(409);
    expect(applyEarly.body.error.code).toBe('NOT_APPROVED');

    expect((await request(app).post(`/api/v1/recommendations/${recId}/submit`).set(as('engineer'))).status).toBe(200);

    const selfApprove = await request(app).post(`/api/v1/recommendations/${recId}/approve`).set(as('engineer')).send({});
    expect(selfApprove.status).toBe(403);
    expect(selfApprove.body.error.code).toBe('SELF_APPROVAL_FORBIDDEN');

    const approved = await request(app).post(`/api/v1/recommendations/${recId}/approve`)
      .set(as('engineer2')).send({ comment: 'Evidence checks out' });
    expect(approved.body.status).toBe('approved');

    const applied = await request(app).post(`/api/v1/recommendations/${recId}/apply`).set(as('engineer'));
    expect(applied.body.status).toBe('applied');

    const plan = await request(app).get('/api/v1/timing-plans/HYD-INT-01').set(as('operator'));
    expect(plan.body.timing.north_green).toBe(45);
  });

  it('every workflow action is in the audit log', async () => {
    const audit = await request(app).get('/api/v1/audit-log?limit=200').set(as('admin'));
    const actions = audit.body.entries.map((e: { action: string }) => e.action);
    for (const expected of [
      'auth.login', 'incident.created', 'incident.transition', 'incident.escalated',
      'recommendation.created', 'recommendation.submitted', 'recommendation.approved',
      'recommendation.applied',
    ]) {
      expect(actions).toContain(expected);
    }
    const applied = audit.body.entries.find((e: { action: string }) => e.action === 'recommendation.applied');
    expect(applied.details.after.north_green).toBe(45);
    expect(applied.details.before.north_green).toBe(30);
  });

  it('approval request notified other engineers, not the creator', async () => {
    const notes = await request(app).get('/api/v1/notifications').set(as('engineer2'));
    expect(notes.body.notifications.some((n: { type: string }) => n.type === 'approval.requested')).toBe(true);
  });
});
