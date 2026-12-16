# UrbanFlow AI — Traffic Congestion Analyzer & Signal Timing Recommendation

An operations console for signalized junctions: measure traffic from
camera images with real object detection, analyse congestion, compute
Webster signal timings, and run changes through an enterprise
workflow — roles, approvals, incidents, audit — instead of applying
them on vibes.

**Honesty rule of this codebase:** synthetic data is labelled
synthetic, heuristic estimates are labelled estimates with the method
stated, simulated telemetry says SIMULATED, and no code path invents
a number when a model/service is unavailable — it errors or degrades
with a visible label.

## What it does

1. **Measure** — YOLO11n (ONNX) runs in the browser via
   onnxruntime-web (WebGPU, WASM fallback). Per-approach vehicle
   counts → passenger-car equivalents → density → green time, with
   the arithmetic shown. Gemini is an optional, labelled secondary
   estimate only.
2. **Analyse** — peak periods, V/C ratio (saturation flow
   28 veh/min/lane), congestion levels, bottleneck ranking, Webster
   proportional green split (120 s cycle, 16 s lost time, 15–65 s
   clamps), before/after queue simulation with identical dynamics
   for both timings.
3. **Operate** — RBAC (Operator / Engineer / Admin), incidents
   auto-created on Severe congestion or V/C ≥ threshold with SLA
   clock and escalation, signal-change approval workflow
   (Draft → Pending → Approved/Rejected → Applied, no
   self-approval), append-only audit log, in-app notifications.
4. **Stream** — WebSocket simulated sensor telemetry (24 approaches,
   2 s snapshots, surge injection); breaches auto-create incidents.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[React ops console]
    YOLO[YOLO11n ONNX<br/>WebGPU / WASM]
    UI --> YOLO
  end
  subgraph Server["Express API (layered)"]
    R[routes] --> S[services] --> Repo[repositories]
    Feed[WebSocket feed<br/>simulator]
  end
  UI -->|REST /api/v1 JWT| R
  UI <-->|WS /api/v1/feed| Feed
  Repo --> PG[(Postgres<br/>Drizzle)]
  S --> Redis[(Redis cache-aside<br/>memory fallback)]
  S -.optional.-> Gemini[Gemini<br/>labelled estimate]
```

Layers: `server/config → db → repositories → services → middleware
→ routes`. Pure analytics in `src/utils` are shared between browser
fallback and server. Decisions: [UPGRADE_NOTES.md](UPGRADE_NOTES.md)
(ADR log) · [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) ·
[docs/INTERVIEW_GUIDE.md](docs/INTERVIEW_GUIDE.md).

## Run it

### Full stack (Docker)

```bash
docker compose up --build
# http://localhost:3000 · API docs http://localhost:3000/api/docs
docker compose stop redis   # watch /ready report degraded cache
```

### Local dev

```bash
npm install
cp .env.example .env   # set JWT_SECRET; DATABASE_URL/REDIS_URL optional
npm run dev            # Vite + API on :3000
```

Without Postgres/Redis the app runs **degraded, honestly**: login
returns 503 and the UI offers a labelled local demo mode (browser
compute, nothing persists); analytics fall back to local compute
with a LOCAL FALLBACK banner; cache falls back to in-memory.

### Demo accounts (seeded, password `Demo@1234`)

| Account | Role | Can |
|---|---|---|
| operator@urbanflow.demo | Operator | view, upload, work incidents |
| engineer@urbanflow.demo | Engineer | + create/submit/apply signal changes |
| engineer2@urbanflow.demo | Engineer | approves Engineer One's drafts |
| admin@urbanflow.demo | Admin | + users, config, audit log |

Demo credentials only — rotate/disable before any real deployment.

## API overview

Versioned REST under `/api/v1`, OpenAPI 3.1 at
`/api/v1/openapi.json`, Swagger UI at `/api/docs`, Prometheus
metrics at `/metrics`, liveness `/health`, capability report
`/ready`.

- Auth: `POST /auth/login|refresh|logout`, `GET /auth/me` (bcrypt,
  JWT access 15 min in memory, rotating refresh cookie with reuse
  detection; role reloaded from DB per request)
- Analytics: `POST /analytics/summary` (cache-aside, hit/miss)
- Data: `GET /intersections`, `POST|GET /detection-runs`,
  `POST /traffic-records/import` (invalidates cache, evaluates
  incidents)
- Incidents: `GET /incidents`, `POST /incidents/evaluate`,
  `POST /incidents/:id/transition|assign|comments`
- Approvals: `GET|POST /recommendations`,
  `POST /recommendations/:id/submit|approve|reject|apply`,
  `GET /timing-plans/:intersectionId`
- Admin: `GET /audit-log`, `GET|POST /users`, `PATCH /users/:id`,
  `GET|PATCH /config`
- Feed: `WS /feed`, `GET /feed/status`,
  `POST /feed/start|stop|surge`

Errors are one shape: `{error:{code,message,requestId,details?}}`.
Request IDs in logs and `x-request-id`. Rate limit 300/min/IP on
`/api`, CORS allowlist from env, zod validation on every body.

## ML approach and its limits

- YOLO11n ONNX (`public/models/yolo11n.onnx`, 10.7 MB; re-export via
  `scripts/export-model.py`). Chosen over YOLOv8n by measured A/B on
  6 real Hyderabad/Kolkata photos: more detections, ~15% faster
  (510–550 ms WASM), smaller. **Licence: AGPL-3.0** (Ultralytics) —
  commercial use needs an enterprise licence.
- Density: `PCE = Σ count×weight` (motorcycle 0.5, car 1.0,
  bus/truck 2.5, bicycle 0.3); `density = clamp(PCE/(lanes×10),0,1)`;
  `green = clamp(round(10+density×50),10,60)` s, shown next to the
  Webster allocation.
- Limits, stated in the UI: dense occluded counts are a **lower
  bound**; COCO has **no auto-rickshaw class** (biggest India gap);
  night/rain/camera angle degrade detection; sample photos are 4
  different locations, not one junction.

## Testing

```bash
npm test                    # 54 unit + integration (PGlite real SQL)
npm run test:coverage       # scoped coverage: core + services
npm run build && npm run test:e2e   # Playwright full workflow
npm run typecheck
```

GitHub Actions CI: typecheck → tests → build → e2e → Docker build.

## Runbook

- `/health` alive? `/ready` shows which dependency is degraded.
- Login 503 → database down; UI local demo mode is the fallback.
- Feed frozen → `GET /api/v1/feed/status`; control needs Engineer+.
- Incidents not auto-creating → check V/C threshold in Admin config.
- `auth.refresh_reuse_detected` in audit → possible token theft;
  that session family is already revoked.
- Logs: structured JSON (pino) with request IDs.

## Limitations & future work

- Demo junctions and the live feed are synthetic/simulated
  (labelled); real deployment needs sensor/camera ingestion (Kafka
  design in ADR-12) and field calibration of PCE/density constants.
- Detection is single-frame counting, not tracking; no
  auto-rickshaw class until fine-tuned on Indian traffic data.
- Gemini estimate/explain and ZIP dataset ingestion have low test
  coverage (~0%); core analytics/workflow paths are covered.
- Docker Compose and live Redis were not verified in the build VM
  (no Docker daemon); the same migration SQL is proven on PGlite
  and cache degradation is unit-tested. CI has not yet run on
  GitHub.
- No email notifications (in-app only, by design — no fake
  sending); no multi-tenancy; `/metrics` should be
  network-restricted.
