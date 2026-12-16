import type { IncomingMessage, Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import type { WorkflowRepositories } from '../repositories/workflow';
import type { AuthService, AuthUser } from './authService';
import { TelemetrySimulator, type TelemetryTick } from './telemetrySimulator';
import type { WorkflowService } from './workflowService';
import type { Metrics } from './metrics';

interface Client {
  ws: WebSocket;
  user: AuthUser | null;
  alive: boolean;
  authTimer: NodeJS.Timeout;
}

/**
 * Real-time operations feed over WebSocket (/api/v1/feed).
 *
 * Auth: first message must be {type:'auth', token} within 5s when a
 * database is configured (JWT verified + user reloaded from DB, same
 * rule as REST). Without a DB the feed runs in labelled local-demo
 * mode — the data is simulated either way, and control actions are
 * then unauthenticated, which is stated in the status payload.
 *
 * Robustness: heartbeat ping/pong with termination of dead clients;
 * slow consumers are skipped when bufferedAmount exceeds 1 MB (they
 * get the next snapshot, never a growing backlog); every tick is a
 * full snapshot with absolute tick number, so a reconnecting client
 * needs no replay.
 *
 * Incident trigger: ticks breaching Severe / V/C threshold are fed to
 * the Phase 3 evaluator (deduped there), throttled to one evaluation
 * per 10s, and an `incident` event is broadcast when one is created.
 */
export class FeedService {
  private wss: WebSocketServer | null = null;
  private clients = new Set<Client>();
  private timer: NodeJS.Timeout | null = null;
  private heartbeat: NodeJS.Timeout | null = null;
  private simulator = new TelemetrySimulator();
  private lastIncidentEval = 0;
  intervalMs = 2000;
  lastTick: TelemetryTick | null = null;

  constructor(
    private deps: {
      auth: AuthService;
      repos: WorkflowRepositories;
      workflow: WorkflowService;
      dbConfigured: boolean;
      metrics?: Metrics;
    },
  ) {}

  get running(): boolean {
    return this.timer !== null;
  }
  get clientCount(): number {
    return this.clients.size;
  }

  status() {
    return {
      running: this.running,
      intervalMs: this.intervalMs,
      clients: this.clientCount,
      tick: this.simulator.tick,
      simulated: true as const,
      authRequired: this.deps.dbConfigured,
      lastSummary: this.lastTick?.summary ?? null,
      simTime: this.lastTick?.simTime ?? null,
    };
  }

  attach(server: Server): void {
    this.wss = new WebSocketServer({ noServer: true });
    server.on('upgrade', (req: IncomingMessage, socket, head) => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (url.pathname !== '/api/v1/feed') {
        socket.destroy();
        return;
      }
      this.wss!.handleUpgrade(req, socket, head, (ws) => this.onConnection(ws));
    });
    this.heartbeat = setInterval(() => {
      for (const client of this.clients) {
        if (!client.alive) {
          client.ws.terminate();
          this.clients.delete(client);
          continue;
        }
        client.alive = false;
        client.ws.ping();
      }
    }, 30_000);
    this.heartbeat.unref();
  }

  private onConnection(ws: WebSocket): void {
    const client: Client = {
      ws,
      user: null,
      alive: true,
      authTimer: setTimeout(() => {
        if (this.deps.dbConfigured && !client.user) ws.close(4401, 'auth timeout');
      }, 5000),
    };
    this.clients.add(client);
    ws.on('pong', () => (client.alive = true));
    ws.on('close', () => {
      clearTimeout(client.authTimer);
      this.clients.delete(client);
    });
    ws.on('message', async (raw) => {
      let msg: { type?: string; token?: string; intervalMs?: number; intersectionId?: string; multiplier?: number };
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (msg.type === 'control') {
        const canControl =
          !this.deps.dbConfigured ||
          client.user?.role === 'engineer' ||
          client.user?.role === 'admin';
        if (!canControl) {
          this.send(client, { type: 'error', message: 'Engineer role required to control the feed' });
          return;
        }
        const action = (msg as { action?: string }).action;
        if (action === 'start') this.start(msg.intervalMs);
        else if (action === 'stop') this.stop();
        else if (action === 'surge' && msg.intersectionId) this.surge(msg.intersectionId, msg.multiplier);
        this.send(client, { type: 'feed_status', status: this.status() });
        return;
      }
      if (msg.type === 'auth') {
        if (!this.deps.dbConfigured) {
          this.send(client, { type: 'auth_ok', mode: 'local-demo', user: null });
          this.sendSnapshot(client);
          return;
        }
        try {
          const { userId } = await this.deps.auth.verifyAccessToken(msg.token ?? '');
          const user = await this.deps.repos.findUserById(userId);
          if (!user || !user.isActive) throw new Error('inactive');
          client.user = {
            id: user.id, email: user.email, displayName: user.displayName,
            role: user.role as AuthUser['role'],
          };
          clearTimeout(client.authTimer);
          this.send(client, { type: 'auth_ok', mode: 'authenticated', user: client.user });
          this.sendSnapshot(client);
        } catch {
          ws.close(4401, 'invalid token');
        }
      }
    });
    this.send(client, { type: 'hello', simulated: true, authRequired: this.deps.dbConfigured, status: this.status() });
    if (!this.deps.dbConfigured) this.sendSnapshot(client);
  }

  private send(client: Client, payload: unknown): void {
    if (client.ws.readyState !== WebSocket.OPEN) return;
    if (client.ws.bufferedAmount > 1_000_000) return; // slow consumer: skip, next snapshot wins
    client.ws.send(JSON.stringify(payload));
  }

  private sendSnapshot(client: Client): void {
    if (this.lastTick) this.send(client, this.lastTick);
  }

  private broadcast(payload: unknown): void {
    for (const client of this.clients) {
      if (this.deps.dbConfigured && !client.user) continue;
      this.send(client, payload);
    }
  }

  start(intervalMs?: number): void {
    if (intervalMs) this.intervalMs = Math.min(Math.max(intervalMs, 500), 10_000);
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => void this.emit(), this.intervalMs);
    this.timer.unref();
    void this.emit();
    this.broadcast({ type: 'feed_status', status: this.status() });
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.broadcast({ type: 'feed_status', status: this.status() });
  }

  surge(intersectionId: string, multiplier?: number): boolean {
    const ok = this.simulator.surge(intersectionId, multiplier);
    if (ok && !this.running) void this.emit();
    return ok;
  }

  /** One tick: simulate, broadcast, maybe trigger incidents. */
  async emit(): Promise<TelemetryTick> {
    const tick = this.simulator.next();
    this.deps.metrics?.feedTicks.inc();
    this.lastTick = tick;
    this.broadcast(tick);
    const breaching = tick.approaches.some(
      (a) => a.congestionLevel === 'Severe' || a.vcRatio >= 1.0,
    );
    const now = Date.now();
    if (breaching && this.deps.dbConfigured && now - this.lastIncidentEval >= 10_000) {
      this.lastIncidentEval = now;
      try {
        const result = await this.deps.workflow.evaluateIncidents(
          TelemetrySimulator.toRecords(tick),
          null,
        );
        if (result.created > 0) {
          this.broadcast({ type: 'incident_created', created: result.created, tick: tick.tick });
        }
      } catch {
        // Incident evaluation failure must not kill the feed.
      }
    }
    return tick;
  }

  close(): void {
    this.stop();
    if (this.heartbeat) clearInterval(this.heartbeat);
    for (const client of this.clients) client.ws.terminate();
    this.wss?.close();
  }
}
