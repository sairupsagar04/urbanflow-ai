import path from 'node:path';
import express from 'express';
import { createApp } from './app';
import { loadEnv } from './config/env';
import { createDb } from './db/client';
import { CacheService } from './services/cache';
import { WorkflowRepositories } from './repositories/workflow';
import { WorkflowService } from './services/workflowService';

/**
 * Process entrypoint: env, wiring, Vite dev middleware / static prod,
 * graceful shutdown. All request handling lives in createApp().
 */
async function main(): Promise<void> {
  const env = loadEnv();
  const dbHandle = env.DATABASE_URL ? createDb(env.DATABASE_URL) : null;
  const cache = new CacheService(env.REDIS_URL, env.ANALYTICS_CACHE_TTL_SEC);
  const app = createApp({ env, dbHandle, cache });

  if (env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(env.PORT, '0.0.0.0', () => {
    console.log(
      JSON.stringify({
        msg: 'urbanflow listening',
        port: env.PORT,
        database: dbHandle ? 'configured' : 'not-configured (degraded)',
        redis: env.REDIS_URL ? 'configured' : 'not-configured (in-memory cache)',
      }),
    );
  });

  // SLA escalation sweep every minute (idempotent; see WorkflowService).
  if (dbHandle) {
    const workflow = new WorkflowService(new WorkflowRepositories(dbHandle.db));
    const sweep = () =>
      workflow.escalateBreached().catch((err) =>
        console.error(JSON.stringify({ msg: 'escalation sweep failed', err: String(err) })),
      );
    sweep();
    setInterval(sweep, 60_000).unref();
  }

  // Real-time telemetry feed (WebSocket upgrade on /api/v1/feed).
  app.locals.feed?.attach(server);

  const shutdown = (signal: string) => {
    console.log(JSON.stringify({ msg: 'shutting down', signal }));
    server.close(async () => {
      await cache.close();
      await dbHandle?.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
