# UrbanFlow AI — Upgrade Notes (ADR log)

## Verified current state vs the upgrade brief (2026-12-16)

Confirmed against the code before changing anything:

- React 19 + Vite + Tailwind 4, Express `server.ts` on port 3000, two API
  routes — as briefed.
- Hash-of-image-bytes fake density in `server.ts`, plus two more invented
  fallbacks the brief did not mention: a hardcoded result on server error
  (48/18/36/14 s) and a hardcoded client fallback (45/20/35/15 s) in
  `ImageTrafficAnalyzer`. All three removed in Phase 1.
- The "bundled sample images" were cartoon SVG scenes with drawn
  rectangles labelled "LIVE FEED". A detector cannot detect them.
  Replaced with real CC BY-SA photographs (see `src/data/sampleImages.ts`).
- The local AI-explain template claimed a flat "24% delay reduction"
  regardless of input. Now derived from the simulation results actually
  supplied, or no number is claimed.
- No tests, no CI, no DB, no auth — as briefed. Phases 2–5 address these.

## Phase 1 — Real ML: YOLO11n in the browser

### ADR-1: Browser inference with onnxruntime-web, not a GPU server

- **Context:** Demo must run anywhere, including an interview room with
  unknown network. Server inference adds hosting cost, upload latency and
  a privacy question (traffic photos leaving the device).
- **Decision:** YOLO11n exported to ONNX (10.7 MB), served as a static
  file, run with onnxruntime-web. WebGPU attempted first when
  `navigator.gpu` exists, WASM fallback. Provider-specific entry points
  are lazy-imported so a WASM-only browser never downloads the ~29 MB
  WebGPU runtime.
- **Alternatives:** Server-side Python inference (better models, but a
  service to host and secure); TensorFlow.js (heavier, weaker YOLO
  support); Gemini vision as primary (a guess, not a measurement — the
  original sin of this codebase).
- **Consequences:** First load downloads model + runtime (~11 MB model,
  ~15 MB WASM, gzip ~4 MB). Inference measured 510–550 ms/image on WASM
  in headless Chromium on this VM; WebGPU should be far faster but is
  **not yet verified** on real hardware — do not claim it until measured.
  Single-threaded WASM (no COOP/COEP headers needed on a static host).

### ADR-2: YOLO11n over YOLOv8n, chosen by measurement

Both were run through the real UI on the 6 bundled samples at
confidence 0.35 (headless Chromium, WASM):

| Sample | YOLOv8n | YOLO11n |
|---|---|---|
| Madhapur congestion | 6 car | 7 car |
| Hyderabad motorcycles | 3 motorcycle | 3 motorcycle |
| Gachibowli flyover | 2 car | 3 car |
| Kolkata Khana Crossing | 2 car | 1 bus + 2 car |
| Cyber Towers night | 2 car + 1 truck | 1 car |
| Tarnaka near-empty | 1 car | 0 |
| Inference | 615–705 ms | 510–550 ms |
| Model size | 12.8 MB | 10.7 MB |

YOLO11n wins on daytime recall, speed and size; it is weaker on the
night sample. Adopted YOLO11n. Honest read of both: in dense occluded
Indian traffic the count is a **lower bound** — the Madhapur frame shows
more cars than either model counts. The UI says this next to the result.

- **Model provenance:** `dynamic/yolo11n.onnx` from
  huggingface.co/unileon-robotics/YOLO11-ONNX (Ultralytics exporter,
  opset 12, dynamic axes), SHA-256
  `b1a053916c9d667d05a53bfb43764a0aabb11dee20795af75b8ce408760685d3`.
  `scripts/export-model.py` re-exports from the official checkpoint.
- **Licence:** Ultralytics YOLO11 weights are **AGPL-3.0**. Fine for a
  portfolio/interview demo with source available; a commercial product
  needs an Ultralytics enterprise licence or a differently-licensed
  detector. Stated in README and in-app Assumptions.

### ADR-3: Density formula — PCE occupancy, stated assumptions

```
PCE     = 0.3*bicycle + 0.5*motorcycle + 1.0*car + 2.5*(bus+truck)
density = clamp(PCE / (lanes * 10), 0, 1)
green   = round(10 + density * 50)   # 10–60 s, original mapping kept
```

10 PCE/lane assumes the camera sees ~60 m of approach and a PCE occupies
~6 m at jam spacing. This is snapshot occupancy, not flow (veh/min): a
single still cannot measure flow, and pretending otherwise was the old
design's flaw. Lane count is operator-adjustable per approach; the full
arithmetic is printed under every result so it can be audited live.

Webster comparison: 104 s green (120 s cycle − 16 s lost) split
proportionally to density (flow-ratio proxy, already lane-normalised),
clamped 15–65 s with iterative redistribution. Pure function,
unit-tested including clamp and missing-approach cases.

### ADR-4: No fake fallbacks, anywhere

Model fails to load → error banner with retry, detection button disabled.
Detection throws → error shown, no numbers. No image → no measurement for
that approach (table shows —, Webster excludes it). Gemini is an optional,
labelled "AI vision estimate" column that never feeds timing; without a
server key the endpoint returns 503 saying so. The old
`/api/analyze-traffic-images` route is deleted (404 verified).

### Verification (Phase 1)

- `npx vitest run` — 17 unit tests: letterbox, decode (both tensor
  layouts, shape rejection, padding undo), NMS (same-class suppression,
  cross-class keep), density arithmetic, Webster split/clamps.
- `npx tsc --noEmit` — clean. `npm run build` — succeeds.
- `node scripts/smoke-detection.mjs` against the production build —
  model READY (WASM), 4 approaches detected with boxes, timing table
  rendered, 6-sample evaluation table rendered, screenshot captured and
  visually inspected (boxes land on vehicles).
- API checks: `/api/health` 200; model file 200; vision-estimate without
  key 503 with honest message; old fake route 404.
- Not verified: WebGPU provider (no GPU in this VM), real user photo
  upload via file picker (same code path as samples, but untested
  end-to-end), mobile browsers.

### Known limits (also in UI)

COCO has no auto-rickshaw class (biggest India gap); night/rain/glare
recall drops; occlusion undercounts; density calibration depends on
camera position; nano model misses small/distant vehicles.

## Phase 2 — Backend architecture

### ADR-5: Layered Express, not a framework rewrite

- **Decision:** `server/` split into config / db / repositories /
  services / middleware / routes, with `createApp(deps)` factory
  (no listen, no Vite) so supertest drives the real app. NestJS was
  considered and rejected: migration cost + decorator magic for a
  single-service app; the layering discipline is what interviewers
  probe, and it is enforced by import direction (routes → services →
  repositories → db; pure analytics stay in `src/utils`, shared with
  the browser fallback).
- **Versioning:** all new routes under `/api/v1`; Phase 1 paths
  (`/api/ai-explain`, `/api/ai-vision-estimate`) kept as aliases.

### ADR-6: Drizzle + Postgres, migrations generated not hand-written

- 9 tables: users, intersections, approaches, traffic_records,
  detection_runs, signal_recommendations, incidents, approvals,
  audit_log. Phase 3 tables exist now so later migrations are additive.
- `drizzle-kit generate` produces SQL from the TS schema — no
  schema/SQL drift. Seed is idempotent (`onConflictDoNothing`) and
  flags demo junctions `is_demo=true`.
- Provenance columns everywhere it matters: `traffic_records.source`,
  `signal_recommendations.synthetic_input`, `intersections.is_demo`.

### ADR-7: Degraded-mode contract (the demo must never die)

| Dependency down | Behaviour |
|---|---|
| Postgres absent/unreachable | Analytics + frontend work; persistence routes 503 `DATABASE_UNAVAILABLE` |
| Redis absent/unreachable | In-memory cache, TTL capped at 60 s so recovery never serves staler data |
| Gemini key absent | Vision estimate 503; explain = local template with derived numbers |
| Analytics API unreachable (browser) | Local compute fallback, banner says LOCAL FALLBACK |

`/health` = liveness. `/ready` = capability report (200 with
`degraded[]`), because the app can still serve core traffic — an
orchestrator restarting it would make things worse, not better.

### ADR-8: Cache-aside analytics

Summary keyed by SHA-256 of input records; response carries
`cache: hit|miss`. Traffic-record import invalidates `analytics:*`.
Verified in tests: miss → hit → import → miss.

### Cross-cutting

Zod validation on every body (400 with field details), consistent
error shape `{error:{code,message,requestId}}`, pino structured logs
with request IDs (echoed in `x-request-id`), rate limit 300/min/IP on
`/api`, CORS allowlist from env, env validated at startup (fail fast),
graceful SIGTERM shutdown, OpenAPI 3.1 at `/api/v1/openapi.json` +
Swagger UI at `/api/docs`.

### Docker

Multi-stage Dockerfile (build → slim runtime, non-root, healthcheck,
migrations+seed on start). `docker-compose.yml`: app + Postgres 16 +
Redis 7 with healthchecks and named volumes.

### Verification (Phase 2)

- 30/30 tests: 17 Phase 1 unit + 11 API tests + 2 cache-degradation tests. DB tests run the real
  generated migration SQL against PGlite (WASM Postgres) — seed
  idempotence, detection-run persistence, unknown-intersection 400,
  import + cache invalidation. Degraded tests: 503 shape, cache
  hit/miss, validation, AI 503/template, OpenAPI, JSON 404.
- Production build + degraded-mode live run: `/health` ok, `/ready`
  degraded with correct capability list, docs/OpenAPI 200,
  intersections 503, Phase 1 detection smoke still passes (persist
  attempts 503 and the UI says runs were not saved).
- NOT verified in the build VM (no Docker daemon; embedded Postgres
  binary cannot exec as the postgres user; Redis binary download
  stalled): `docker compose up` end-to-end and live Redis cache hits.
  The same migration SQL is proven on PGlite, cache degradation is
  unit-tested against an unreachable Redis, and compose is the first
  thing to run on a Docker machine.

## Phase 3 — Auth, RBAC, enterprise workflow

### ADR-9: JWT access + rotating refresh cookie (not sessions, not localStorage)

- Access token 15 min, browser memory only. Refresh token opaque,
  httpOnly cookie scoped to /api/v1/auth, rotated every use, stored
  as SHA-256 hash. Reuse of a rotated token revokes the whole family
  and audits `auth.refresh_reuse_detected` (theft detection).
- bcrypt cost 12. Login errors identical for unknown email / bad
  password / inactive user (no enumeration).
- `requireAuth` reloads the user row on every request: role and
  active checks use current DB state, never stale JWT claims.
  Demotion/deactivation is immediate. Cost: one indexed PK lookup
  per request — acceptable, and the right trade for an ops console.
- Production refuses to boot with the dev JWT secret.
- Seeded demo accounts (password `Demo@1234`, documented demo only):
  operator / engineer / engineer2 / admin @urbanflow.demo. The second
  engineer exists so no-self-approval is demonstrable.
- No database = no login (503). The UI offers an explicitly labelled
  local demo mode (nothing persists, browser compute) instead of
  fake auth.

### Role matrix (server-enforced on every route)

| Capability | Operator | Engineer | Admin |
|---|---|---|---|
| View dashboards/analytics, upload/import, detection runs | ✓ | ✓ | ✓ |
| Acknowledge/work/comment incidents | ✓ | ✓ | ✓ |
| Assign incidents, escalate-check | — | ✓ | ✓ |
| Create/submit/decide/apply signal changes | — | ✓ | ✓ |
| User management, system config, audit viewer | — | — | ✓ |

UI hides what the role cannot do; the server 403s regardless.

### ADR-10: Incident workflow

Auto-create on Severe congestion or V/C ≥ threshold (system_config
`incident_vc_threshold`, default 1.0, admin-editable, audited).
Triggered by import and by explicit evaluate. Evidence snapshot
(V/C, level, queue growth, delay, threshold) stored at trigger time.
Dedup: one open incident per intersection+approach. Severity from
V/C (≥1.3 critical/30 min SLA, ≥1.1 high/2 h, ≥threshold medium/8 h).
Lifecycle state machine New→Acknowledged→In Progress→Resolved→Closed
(409 on illegal moves), assignment (engineer+), comments, full event
history. SLA sweep every minute in the server process; escalation is
idempotent (`UPDATE ... WHERE escalated_at IS NULL`) so retries
cannot duplicate notifications/audit.

### ADR-11: Signal-change approval workflow

Draft → Pending Approval → Approved/Rejected → Applied. Segregation
of duties: creator cannot decide own draft (403
SELF_APPROVAL_FORBIDDEN), checked against DB-loaded actor. Apply
only from Approved (409 NOT_APPROVED otherwise); writes the
intersection timing plan and an audit entry with before/after
timings + rationale, in one transaction with the status change.
Every workflow mutation audits inside the same DB transaction —
state and audit commit together or not at all.

### Notifications

In-app only (no fake email): incident created → all roles; assigned
→ assignee; SLA breach → admins + assignee; approval requested →
engineers/admins except creator; decision → creator. Bell with
unread count in the UI.

### Verification (Phase 3)

- 38/38 tests (17 ML unit + 8 API + 2 cache + 11 workflow).
  Workflow tests on PGlite real SQL: login/enumeration, refresh
  rotation + reuse family-revoke, RBAC 403 matrix, incident
  auto-create/dedup/lifecycle 409/comments/history, SLA escalation
  idempotence, draft→submit→self-approve 403→approve→apply→timing
  plan, audit contains every action with before/after, notifications.
- Live degraded run: login 503 without DB (honest), login screen
  renders with demo accounts, local demo mode detection smoke passes.
- Not verified: full login→workflow click-through in a real browser
  against live Postgres (no Docker in VM; same SQL proven on PGlite).

## Phase 4 — Real-time operations feed

### ADR-12: WebSocket snapshots, not deltas; simulator labelled everywhere

- `ws` server on `/api/v1/feed`. Every tick (default 2 s, 0.5–10 s
  configurable) is a full snapshot of all 24 approaches with absolute
  tick number + simulated clock: reconnect needs no replay, slow
  clients skip frames (bufferedAmount > 1 MB) instead of building a
  backlog. Heartbeat ping/pong 30 s, dead clients terminated.
- Auth: first WS message `{type:'auth', token}` (token never in URL,
  so it cannot leak into logs), JWT verified + user reloaded from DB,
  5 s auth timeout. Feed control (start/stop/surge) is engineer/admin
  only, over WS or REST (`/feed/start|stop|surge|status`). Without a
  DB, labelled local-demo mode (status payload says authRequired:
  false) — data is simulated either way.
- Simulator model: base demand = lanes × saturation (28 veh/min/lane)
  × junction load factor; twin-peak time-of-day factor (08:30/18:30)
  on a simulated clock advancing 5 min/tick; mean-reverting random
  walk (traffic inertia); queue accumulates above effective green
  capacity; surge multiplier per junction decaying ~10 ticks. RNG
  seedable for deterministic tests. Every payload carries
  `simulated: true`; UI header says SIMULATED SENSOR FEED.
- Server computes V/C + congestion per approach (same pure functions
  as analytics). Breaching ticks feed the Phase 3 incident evaluator
  (throttled 10 s, deduped there); `incident_created` broadcast.
- Client: reconnect exponential backoff + jitter (1 s → 30 s cap),
  state applied at most 2×/s regardless of tick rate, connection +
  running status shown, stop freezes values. Bottlenecks view (and
  its badge) switches to live ticks while the feed runs.

### Scaling beyond demo (10,000 junctions)

What breaks first, in order:
1. **Single-process fan-out.** One Node process broadcasting
   40,000 approaches × every 2 s to all clients is ~MB/s per client
   and one GC pause stalls everyone. Fix: shard by corridor/region;
   clients subscribe to a viewport/corridor topic, not the city.
2. **Ingestion.** Real sensors need a broker: Kafka partitioned by
   junction_id (ordering per junction, parallel across junctions),
   schema registry, idempotent consumers keyed by
   (junction, approach, sensor timestamp) so redelivery cannot
   double-count. Stream processor (Flink/Kafka Streams) computes
   rolling V/C windows; the API serves materialised state.
3. **Incident evaluation per tick** becomes a stream rule with
   windowed dedup state, not a DB query per breach.
4. **WebSocket tier** goes stateless behind a load balancer with
   Redis pub/sub (or Kafka) fan-out between nodes; sticky sessions
   not required because snapshots are self-contained.
5. **Storage**: raw telemetry to a time-series store (Timescale/
   ClickHouse) with downsampling; Postgres keeps workflow state only.
Backpressure policy stays: drop frames for slow consumers, never
queue unboundedly — a stale snapshot is worse than a skipped one.

### Verification (Phase 4)

- 44/44 tests. New: peak-pattern ordering, seeded determinism,
  surge raises target V/C > 1.0; WS auth_ok, operator control
  rejected, engineer start streams ticks, surge auto-creates a real
  incident (checked via REST), stop freezes tick count, status API.
- Live browser smoke (local demo): feed connected, tick 3 max V/C
  1.05, surge → Cyber Towers East V/C 1.63 Severe, bottlenecks badge
  updated live to 15.

## Phase 5 — Quality, testing, CI/CD, observability

### Test pyramid as built

- **Unit (pure core):** detection decode/NMS/PCE (17), V/C +
  congestion boundaries, bottleneck evidence, Webster equal/skewed/
  clamped splits + lost time, queue simulation honesty (10).
- **Integration (supertest + PGlite real SQL):** degraded contract,
  analytics cache invalidation, auth/refresh-reuse, RBAC 403 matrix,
  incident lifecycle/SLA, approval segregation of duties, WS feed
  auth/control/surge-incident/stop-freeze.
- **E2E (Playwright, real Chromium):** login engineer → YOLO sample
  detection → drafts → submit → login engineer2 → approve → apply →
  login admin → audit entry → /metrics check. `npm run test:e2e`
  (needs production build; PGlite stands in for Postgres, same SQL).
- **Coverage** (`npm run test:coverage`, scoped to utils/ml/server
  services+middleware): detection 96%, trafficAnalytics 92%,
  trafficSimulator 100%, telemetrySimulator 98%, workflowService 83%,
  feedService 79%. Honest gaps: aiService and imageDatasetProcessor
  ~0% (Gemini + ZIP ingestion paths), signalOptimizer time-period
  helpers 52%.

### Two honesty bugs found by the new tests and fixed

1. Queue simulation had different before/after coefficients, so the
   "after" timing always won regardless of the split. Now identical
   dynamics; delay is per-approach demand-weighted (aggregate
   capacity is constant when total green is, so aggregate delay
   could never change). Identical timings now simulate 0% change;
   starving the loaded approach simulates worse.
2. Webster normalization dumped the whole rounding diff on one
   approach and clamped, breaking the green sum under skew. Now
   redistributes second-by-second within bounds; sum = cycle − lost
   time whenever bounds allow.

### Observability

`/metrics` (Prometheus, prom-client): HTTP latency histogram +
request counter by method/normalised-route/status, client-reported
detection inference histogram by provider, WS client gauge, feed
tick counter, cache hit/miss, open incidents by severity (queried on
scrape), plus default Node process metrics. Restrict /metrics at the
network layer in real deployments.

### CI

`.github/workflows/ci.yml`: npm ci → typecheck → tests → build →
Chromium install → e2e → docker build. Any step failing fails the
pipeline. Not yet run on GitHub (repo is local); every step except
docker build was run locally with the same commands.

## Phase 6 — Documentation & interview readiness

- README rewritten: problem, Mermaid architecture, data flow, ML
  approach + limits, Docker/local run, demo accounts, API overview,
  testing, runbook, honest limitations.
- `docs/ARCHITECTURE.md`: component diagram, sequence diagram
  (image → detection → draft → submit → approve → apply), data-model
  provenance, degraded-mode contract table, scaling summary,
  failure-mode/mitigation table.
- `docs/INTERVIEW_GUIDE.md`: 2-minute pitch, 10 deep-dive Q&As
  (Webster vs RL, browser vs server inference, density formula,
  bad-recommendation gates, city scale, synthetic data, JWT/refresh,
  dependency failure, detection quality, test-caught bugs), exact
  4-minute demo script with fallbacks.
- In-app Assumptions view gained a "What is real, synthetic, and
  simulated" section matching final reality.
- Every documented route/table/count verified against code
  (14 tables in migrations; 54 tests re-run green; typecheck and
  production build clean).
- Version 1.0.0. All six phases complete.
