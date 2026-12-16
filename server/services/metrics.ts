import type { NextFunction, Request, Response } from 'express';
import {
  Counter,
  Gauge,
  Histogram,
  Registry,
  collectDefaultMetrics,
} from 'prom-client';

/**
 * Prometheus metrics (Phase 5). Real values from the running system:
 * HTTP latency histogram by method/route/status, detection inference
 * time reported by clients, live WebSocket clients, feed ticks,
 * cache hit/miss, open incidents by severity (queried on scrape).
 * Route labels are normalised (ids collapsed) to bound cardinality.
 */
export class Metrics {
  readonly registry = new Registry();
  private httpDuration: Histogram;
  private httpRequests: Counter;
  readonly detectionInference: Histogram;
  readonly feedTicks: Counter;
  private wsClients: Gauge;
  private incidentsBySeverity: Gauge;
  private cacheOps: Gauge;

  constructor() {
    collectDefaultMetrics({ register: this.registry, prefix: 'urbanflow_' });
    this.httpDuration = new Histogram({
      name: 'urbanflow_http_request_duration_seconds',
      help: 'HTTP request latency',
      labelNames: ['method', 'route', 'status'],
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
      registers: [this.registry],
    });
    this.httpRequests = new Counter({
      name: 'urbanflow_http_requests_total',
      help: 'HTTP requests',
      labelNames: ['method', 'route', 'status'],
      registers: [this.registry],
    });
    this.detectionInference = new Histogram({
      name: 'urbanflow_detection_inference_seconds',
      help: 'Client-reported YOLO inference time',
      labelNames: ['provider'],
      buckets: [0.05, 0.1, 0.25, 0.5, 0.75, 1, 1.5, 2.5, 5],
      registers: [this.registry],
    });
    this.feedTicks = new Counter({
      name: 'urbanflow_feed_ticks_total',
      help: 'Simulated telemetry ticks emitted',
      registers: [this.registry],
    });
    this.wsClients = new Gauge({
      name: 'urbanflow_websocket_clients',
      help: 'Connected live-feed WebSocket clients',
      registers: [this.registry],
    });
    this.incidentsBySeverity = new Gauge({
      name: 'urbanflow_open_incidents',
      help: 'Open incidents by severity',
      labelNames: ['severity'],
      registers: [this.registry],
    });
    this.cacheOps = new Gauge({
      name: 'urbanflow_cache_operations',
      help: 'Analytics cache hits/misses since start',
      labelNames: ['result', 'backend'],
      registers: [this.registry],
    });
  }

  middleware() {
    return (req: Request, res: Response, next: NextFunction): void => {
      const start = process.hrtime.bigint();
      res.on('finish', () => {
        const route = normalizeRoute(req.path);
        const labels = { method: req.method, route, status: String(res.statusCode) };
        this.httpDuration.observe(labels, Number(process.hrtime.bigint() - start) / 1e9);
        this.httpRequests.inc(labels);
      });
      next();
    };
  }

  setWsClients(n: number): void {
    this.wsClients.set(n);
  }
  setIncidents(counts: Record<string, number>): void {
    for (const severity of ['critical', 'high', 'medium', 'low']) {
      this.incidentsBySeverity.set({ severity }, counts[severity] ?? 0);
    }
  }
  setCache(stats: { hits: number; misses: number; backend: string }): void {
    this.cacheOps.set({ result: 'hit', backend: stats.backend }, stats.hits);
    this.cacheOps.set({ result: 'miss', backend: stats.backend }, stats.misses);
  }

  async render(): Promise<string> {
    return this.registry.metrics();
  }
  get contentType(): string {
    return this.registry.contentType;
  }
}

export function normalizeRoute(path: string): string {
  return path
    .split('/')
    .map((seg) => (/^\d+$/.test(seg) || /^[A-Z]{3}-INT-\d+$/.test(seg) ? ':id' : seg))
    .join('/');
}
