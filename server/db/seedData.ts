import { HYDERABAD_INTERSECTIONS } from '../../src/data/demoDataset';
import type { Db } from './client';
import bcrypt from 'bcryptjs';
import { approaches, intersections, systemConfig, users } from './schema';

/**
 * Seeds the 6 synthetic demo junctions, flagged is_demo=true everywhere.
 * Idempotent: safe to run on every container start.
 * Accepts any Drizzle pg-compatible db (node-postgres in prod, PGlite
 * in tests) — the queries are identical.
 */
export async function seedDemoIntersections(db: Db): Promise<number> {
  let seeded = 0;
  for (const meta of HYDERABAD_INTERSECTIONS) {
    await db
      .insert(intersections)
      .values({
        id: meta.id,
        name: meta.name,
        area: meta.area,
        city: meta.city,
        lat: meta.lat,
        lng: meta.lng,
        corridor: meta.corridor,
        isDemo: true,
      })
      .onConflictDoNothing();
    for (const [direction, a] of Object.entries(meta.approaches)) {
      await db
        .insert(approaches)
        .values({
          intersectionId: meta.id,
          direction,
          roadName: a.road_name,
          lanes: a.lanes,
          speedLimitKmh: a.speed_limit,
        })
        .onConflictDoNothing();
    }
    seeded++;
  }
  return seeded;
}

/**
 * Demo accounts, one per role (+ a second engineer so the
 * no-self-approval rule can actually be demonstrated).
 * Password for all: Demo@1234 — documented demo credentials only;
 * rotate/disable before any real deployment.
 */
export const DEMO_ACCOUNTS = [
  { email: 'operator@urbanflow.demo', displayName: 'Demo Operator', role: 'operator' as const },
  { email: 'engineer@urbanflow.demo', displayName: 'Demo Engineer', role: 'engineer' as const },
  { email: 'engineer2@urbanflow.demo', displayName: 'Demo Engineer Two', role: 'engineer' as const },
  { email: 'admin@urbanflow.demo', displayName: 'Demo Admin', role: 'admin' as const },
];
export const DEMO_PASSWORD = 'Demo@1234';

export async function seedDemoUsers(db: Db): Promise<number> {
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 12);
  for (const account of DEMO_ACCOUNTS) {
    await db
      .insert(users)
      .values({ ...account, passwordHash })
      .onConflictDoNothing();
  }
  await db
    .insert(systemConfig)
    .values({ key: 'incident_vc_threshold', value: 1.0 })
    .onConflictDoNothing();
  return DEMO_ACCOUNTS.length;
}
