/**
 * Apply migrations + seed demo junctions.
 * Usage: DATABASE_URL=postgres://... npm run db:migrate
 * In Docker Compose this runs automatically before the app starts
 * (see docker-entrypoint in Dockerfile).
 */
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { loadEnv } from '../config/env';
import { createDb } from './client';
import { seedDemoIntersections, seedDemoUsers } from './seedData';

async function main(): Promise<void> {
  const env = loadEnv();
  if (!env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required for migrations');
  }
  const handle = createDb(env.DATABASE_URL);
  try {
    // Works in dev (tsx server/db/migrate.ts) and bundled prod
    // (dist/migrate.cjs with dist/migrations copied by the build).
    const candidates = [
      path.join(process.cwd(), 'dist', 'migrations'),
      path.join(process.cwd(), 'server', 'db', 'migrations'),
    ];
    const migrationsFolder = candidates.find((c) => existsSync(c));
    if (!migrationsFolder) {
      throw new Error(`Migrations folder not found (looked in ${candidates.join(', ')})`);
    }
    await migrate(handle.db, { migrationsFolder });
    const seeded = await seedDemoIntersections(handle.db);
    const seededUsers = await seedDemoUsers(handle.db);
    console.log(JSON.stringify({ msg: 'migrations applied', seededDemoIntersections: seeded, seededDemoUsers: seededUsers }));
  } finally {
    await handle.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
