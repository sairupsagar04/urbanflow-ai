# UrbanFlow AI — Architecture

Companion to [UPGRADE_NOTES.md](../UPGRADE_NOTES.md) (ADR log with
alternatives and trade-offs per decision). This document is the map;
the ADRs are the reasoning.

## Components

```mermaid
flowchart TB
  subgraph Browser
    UI[React 19 ops console]
    ML[YOLO11n ONNX<br/>onnxruntime-web]
    Local[Pure analytics<br/>src/utils fallback]
    UI --> ML
    UI --> Local
  end
  subgraph API["Express API — server/"]
    MW[middleware<br/>auth · RBAC · errors · metrics · rate limit]
    Routes[routes<br/>zod schemas]
    Services[services<br/>analytics · workflow · feed · auth · cache · ai]
    Repos[repositories<br/>only SQL layer]
    MW --> Routes --> Services --> Repos
  end
  UI -->|REST JWT| MW
  UI <-->|WebSocket| Services
  Repos --> PG[(Postgres 16<br/>14 tables, Drizzle)]
  Services --> Redis[(Redis 7<br/>cache-aside)]
  Services -.optional, labelled.-> Gemini[Gemini estimate]
```

| Layer | Responsibility | Key files |
|---|---|---|
| Browser ML | letterbox → inference → decode → class-aware NMS → PCE density | `src/ml/detection.ts`, `yoloDetector.ts` |
| Pure core | V/C, congestion, Webster, queue sim — shared browser/server, unit-tested | `src/utils/*` |
| Routes | HTTP shape, zod validation, role gates | `server/routes/*` |
| Services | business rules: workflow state machines, feed, auth tokens, cache | `server/services/*` |
| Repositories | all SQL; null DB → 503, never invented data | `server/repositories/*` |
| DB | generated migrations, idempotent seed, provenance flags | `server/db/*` |

## Sequence: image → detection → recommendation → approval → apply

```mermaid
sequenceDiagram
  actor Eng as Engineer
  participant UI as Browser (YOLO)
  participant API as Express API
  participant DB as Postgres
  actor Eng2 as Engineer Two
  Eng->>UI: upload approach photos
  UI->>UI: YOLO11n counts → PCE density → green time
  UI->>API: POST /detection-runs (persist measurement)
  API->>DB: insert run + audit
  Eng->>API: POST /recommendations (Webster draft)
  Eng->>API: POST /recommendations/:id/submit
  API->>DB: pending_approval + approval row + audit + notify engineers
  Eng2->>API: POST /recommendations/:id/approve
  Note over API: 403 if approver == creator (DB-checked)
  Eng->>API: POST /recommendations/:id/apply
  API->>DB: timing plan + status applied + audit(before/after) — one transaction
```

## Data model highlights

14 tables: users, refresh_tokens, intersections, approaches,
traffic_records, detection_runs, signal_recommendations, approvals,
timing_plans, incidents, incident_events, notifications, audit_log,
system_config. Provenance is a column, not a comment:
`intersections.is_demo`, `traffic_records.source`,
`signal_recommendations.synthetic_input`. Audit log is append-only
(no update/delete code paths) and workflow mutations write audit in
the same transaction as the state change.

## Degraded-mode contract

| Dependency down | Behaviour |
|---|---|
| Postgres | login/persistence 503; UI labelled local demo mode; browser analytics |
| Redis | in-memory cache, 60 s TTL cap |
| Gemini key absent | estimate 503; explain = local template with derived numbers |
| Analytics API unreachable | local compute + LOCAL FALLBACK banner |
| Model fails to load | clear error state, no invented density |
| WebSocket drops | client backoff reconnect; snapshot resync, no replay needed |

`/health` is liveness; `/ready` is a capability report (200 with a
`degraded[]` list) because restarting a partially-working ops
console makes things worse.

## Scaling

Full discussion in UPGRADE_NOTES ADR-12. Summary: shard fan-out by
corridor, Kafka partitioned by junction_id with idempotent consumers
keyed by (junction, approach, sensor timestamp), stream-processed
rolling V/C, stateless WS tier with Redis/Kafka fan-out, time-series
store for raw telemetry, Postgres keeps workflow state. First thing
to break is single-process broadcast; backpressure policy (drop
frames for slow consumers) stays at every scale.

## Failure modes & mitigations

| Failure | Mitigation in code |
|---|---|
| Refresh token stolen & reused | rotation + family revocation + audit |
| Stale JWT role after demotion | user reloaded from DB per request |
| Self-approved signal change | segregation of duties, 403, tested |
| Apply without approval | state machine 409, tested |
| Duplicate incidents from feed | one open per junction+approach, eval throttle |
| Duplicate SLA escalation | `UPDATE ... WHERE escalated_at IS NULL` |
| Cache serving stale analytics | import invalidates; memory TTL capped |
| Slow WS consumer | frame skip at 1 MB buffered, heartbeat termination |
| Bad input | zod on every body, consistent error shape |
| Secret misconfiguration | production refuses dev JWT secret |
