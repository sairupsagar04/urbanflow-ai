/**
 * End-to-end smoke test (Phase 5): real browser, real app, real SQL
 * (PGlite), real YOLO detection.
 * login (engineer) -> load sample photos -> detection results ->
 * create recommendation drafts -> submit -> logout -> login
 * (engineer2) -> approve -> apply -> login (admin) -> audit entry.
 * Requires a production build (dist/) and Chromium
 * (CHROMIUM_PATH or Playwright cache). Exit non-zero on any failure.
 */
import { createServer } from 'node:http';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import express from 'express';
import { chromium } from 'playwright-core';
import { createApp } from '../server/app';
import { loadEnv } from '../server/config/env';
import * as schema from '../server/db/schema';
import { seedDemoIntersections, seedDemoUsers } from '../server/db/seedData';
import { Repositories } from '../server/repositories';
import { WorkflowRepositories } from '../server/repositories/workflow';
import { CacheService } from '../server/services/cache';

function findChromium(): string {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  const cache = path.join(homedir(), '.cache', 'ms-playwright');
  if (existsSync(cache)) {
    for (const dir of readdirSync(cache).sort().reverse()) {
      for (const rel of ['chrome-linux/chrome', 'chrome-linux/headless_shell']) {
        const candidate = path.join(cache, dir, rel);
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  throw new Error('Chromium not found: set CHROMIUM_PATH or run: npx playwright install chromium');
}

async function main(): Promise<void> {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  const migrationsDir = path.join(process.cwd(), 'server/db/migrations');
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) {
    for (const stmt of readFileSync(path.join(migrationsDir, file), 'utf8').split('--> statement-breakpoint')) {
      if (stmt.trim()) await client.exec(stmt);
    }
  }
  await seedDemoIntersections(db as never);
  await seedDemoUsers(db as never);

  const env = loadEnv({ NODE_ENV: 'test', JWT_SECRET: 'e2e-secret-at-least-32-characters-long', CORS_ORIGINS: 'http://localhost:4317' } as NodeJS.ProcessEnv);
  const cache = new CacheService(undefined, 300);
  const app = createApp({
    env, dbHandle: null, cache,
    repositories: new Repositories(db as never),
    workflowRepositories: new WorkflowRepositories(db as never),
  });
  const distPath = path.join(process.cwd(), 'dist');
  app.use(express.static(distPath));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(distPath, 'index.html'));
  });
  const server = createServer(app);
  app.locals.feed.attach(server);
  await new Promise<void>((resolve) => server.listen(4317, resolve));
  const port = (server.address() as { port: number }).port;
  const base = `http://localhost:${port}`;
  console.log(`e2e server ${base}`);

  const browser = await chromium.launch({ executablePath: findChromium(), args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  page.on('console', (m) => console.log('browser:', m.type(), m.text().slice(0, 200)));
  page.on('pageerror', (e) => console.log('pageerror:', String(e).slice(0, 300)));
  const step = (msg: string) => console.log(`  ✓ ${msg}`);

  try {
    await page.goto(base, { waitUntil: 'networkidle' });
    await page.locator('input[autocomplete="username"]').fill('engineer@urbanflow.demo');
    await page.locator('input[autocomplete="current-password"]').fill('Demo@1234');
    await page.getByRole('button', { name: 'SIGN IN', exact: true }).click();
    await page.getByText(/role: engineer/).waitFor({ timeout: 15_000 });
    step('login as engineer');

    await page.getByText(/MODEL READY/).waitFor({ timeout: 90_000 });
    await page.getByRole('button', { name: /LOAD BUNDLED SAMPLE PHOTOS/ }).click();
    await page.getByRole('button', { name: /RUN DETECTION/ }).click();
    await page.getByText(/RECOMMENDED GREEN TIME/).waitFor({ timeout: 90_000 });
    step('YOLO detection on sample photos produced green-time recommendation');

    await page.getByRole('button', { name: 'Approvals' }).click();
    await page.getByRole('button', { name: /CREATE DRAFTS FROM WEBSTER/ }).click();
    await page.getByText(/draft\(s\) created/).waitFor({ timeout: 15_000 });
    step('recommendation drafts created');
    await page.getByRole('button', { name: 'submit' }).first().click();
    await page.getByText('Submitted for approval.').waitFor({ timeout: 15_000 });
    step('draft submitted for approval');

    await page.getByRole('button', { name: 'SIGN OUT' }).click();
    await page.locator('input[autocomplete="username"]').fill('engineer2@urbanflow.demo');
    await page.locator('input[autocomplete="current-password"]').fill('Demo@1234');
    await page.getByRole('button', { name: 'SIGN IN', exact: true }).click();
    await page.getByText(/role: engineer/).waitFor({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Approvals' }).click();
    await page.getByRole('button', { name: 'approve' }).first().click();
    await page.getByText('Approved.').waitFor({ timeout: 15_000 });
    step('second engineer approved (no self-approval)');
    await page.getByRole('button', { name: 'apply' }).first().click();
    await page.getByText(/Applied — timing plan written/).waitFor({ timeout: 15_000 });
    step('approved change applied');

    await page.getByRole('button', { name: 'SIGN OUT' }).click();
    await page.locator('input[autocomplete="username"]').fill('admin@urbanflow.demo');
    await page.locator('input[autocomplete="current-password"]').fill('Demo@1234');
    await page.getByRole('button', { name: 'SIGN IN', exact: true }).click();
    await page.getByText(/role: admin/).waitFor({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Audit Log' }).click();
    await page.getByText('recommendation.applied').waitFor({ timeout: 15_000 });
    step('audit log contains recommendation.applied');

    const metrics = await (await fetch(`${base}/metrics`)).text();
    if (!metrics.includes('urbanflow_http_request_duration_seconds')) {
      throw new Error('/metrics missing HTTP histogram');
    }
    if (!metrics.includes('urbanflow_detection_inference_seconds')) {
      throw new Error('/metrics missing detection inference histogram');
    }
    step('/metrics exposes HTTP + inference histograms');

    console.log('E2E PASS');
  } finally {
    await browser.close();
    app.locals.feed.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await cache.close();
    await client.close();
  }
}

main().catch((err) => {
  console.error('E2E FAIL', err);
  process.exit(1);
});
