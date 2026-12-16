# UrbanFlow AI — Interview Guide

Every answer below matches the code as built. Numbers are measured,
not rounded up. If you don't know a follow-up, say what you'd check —
that is also the project's design philosophy.

## 2-minute pitch

"UrbanFlow is a traffic operations console for signalized junctions.
It started as a demo that guessed congestion with an LLM and, without
an API key, literally hashed the image bytes to invent a density. I
rebuilt it in six phases so every number is defensible.

First, measurement: YOLO11n runs in the browser via ONNX — WebGPU
with WASM fallback, about 510 to 550 milliseconds per image measured
headless. Counts become passenger-car equivalents, then density,
then green time, and the UI shows the arithmetic. I picked YOLO11n
over YOLOv8n by A/B testing both on real Hyderabad photos.

Second, the backend: layered Express, Postgres with Drizzle, Redis
cache-aside with an in-memory fallback, and a degraded-mode contract
— if the database is down, login 503s and the UI says so instead of
faking auth.

Third, the enterprise workflow, which is the ServiceNow-shaped part:
three roles enforced server-side, incidents auto-created when V/C
crosses a threshold with an SLA clock and escalation, and signal
changes that go Draft, Pending Approval, Approved, Applied — you
cannot approve your own draft, and applying writes the timing plan
and a before/after audit entry in one transaction.

Fourth, a WebSocket simulated telemetry feed — labelled simulated —
where a surge auto-creates a real incident through the same workflow.
Fifth, quality: 54 tests, a Playwright end-to-end that logs in, runs
detection, approves and applies, Prometheus metrics, and CI. Testing
caught two honesty bugs in the original code, including a simulation
that was rigged so the recommendation always won. I fixed both and
kept the tests that prove it.

The rule throughout: synthetic data is labelled, estimates state
their method, and nothing invents a number when a service is down."

## 10 deep-dive questions

**1. Why Webster instead of reinforcement learning?**
Webster is the industry-standard analytical method: proportional
green split by flow ratio, with lost time and min/max clamps. It's
deterministic, explainable to a traffic engineer, and needs no
training data — which we don't have for Hyderabad junctions. RL
needs a calibrated simulator and months of data; recommending it
here would be résumé-driven design. The architecture leaves room:
recommendations are drafts behind approval, so a future RL policy
plugs into the same workflow.

**2. Why browser inference instead of a GPU server?**
The demo and the product both win: no GPU cost, no image upload
latency or privacy issue, works offline after load. Cost is a
10.7 MB model download and ~0.5 s WASM inference. Server inference
would matter for video-rate multi-camera streams — that's the
scaling path, and the detection-run API already accepts results
from any producer.

**3. How does density become green time, exactly?**
PCE weights: motorcycle 0.5, car 1.0, bus/truck 2.5, bicycle 0.3.
Density = PCE / (lanes × 10), clamped 0–1, where 10 PCE per lane is
roughly a 60 m approach at jam spacing. Green = 10 + density × 50,
clamped 10–60 s. It's a documented heuristic, shown in the UI next
to the Webster allocation, and the constant is the first thing I'd
calibrate with field data.

**4. How do you prevent a bad recommendation being applied?**
Four gates: only Engineers create drafts; a different Engineer must
approve (self-approval is 403, checked against the DB-loaded user,
not JWT claims); apply only from Approved state (409 otherwise);
apply writes timing plan + before/after audit atomically. Synthetic
input is flagged on the recommendation itself.

**5. What happens at city scale — 10,000 junctions?**
Single-process WebSocket fan-out breaks first. Then: Kafka
partitioned by junction, idempotent consumers, stream-computed
rolling V/C, corridor-sharded subscriptions, stateless WS tier,
time-series store for raw telemetry. Full ordering in ADR-12.

**6. How is synthetic data handled?**
Provenance columns (`is_demo`, `source`, `synthetic_input`), banners
in the UI, `simulated: true` in every feed payload, and analytics
responses carry `synthetic: true` so demo data can't be laundered
into a report. The original hash-fallback that invented densities
was deleted, not hidden.

**7. JWT vs sessions? Why refresh rotation?**
Access token 15 min in memory only — never localStorage, so XSS
can't steal a long-lived credential. Refresh is an httpOnly cookie,
rotated every use, stored hashed; reuse of a rotated token revokes
the whole family and audits it, which turns token theft into a
detectable event. Role is reloaded from DB per request so demotion
is immediate.

**8. What does the system do when Redis/Postgres/Gemini is down?**
Degraded-mode contract: cache falls back to memory with a shorter
TTL; persistence 503s with a consistent error shape; login 503s and
the UI offers labelled local demo mode; Gemini estimate 503s and
explain uses a local template that derives its numbers or claims
none. `/ready` reports capabilities instead of pretending.

**9. How do you know the detection is any good?**
Measured, with limits stated: A/B YOLOv8n vs YOLO11n on 6 real
photos, counts and inference time in the UI evaluation section.
Dense occluded counts are a lower bound; COCO has no auto-rickshaw
class, which is the biggest India-specific gap; night shots detect
less. Next step is fine-tuning on Indian traffic data — I won't
claim accuracy I haven't measured.

**10. Tell me about a bug your tests caught.**
Two. The queue simulation used different coefficients for before and
after, so recommendations always "improved" delay — and aggregate
capacity is constant when total green is, so it couldn't have shown
anything else. I made dynamics identical and per-approach; identical
timings now simulate 0%. And Webster normalization broke the green
sum under skewed demand; now it redistributes within bounds. Both
have regression tests.

## Demo script (exact clicks, ~4 minutes)

Prereq: `docker compose up --build`, open http://localhost:3000.
Fallback if Docker/network fails: `npm run dev`, then **Continue in
local demo mode** — detection, analytics and live feed still work;
workflow steps need the database, say so plainly.

1. **Login** as `engineer@urbanflow.demo` / `Demo@1234`. Point at
   role in the header. (15 s)
2. **Image Traffic Analysis** → wait MODEL READY → **Load bundled
   sample photos** → **Run detection**. Show boxes, counts, PCE
   arithmetic, linear vs Webster greens. Say the lower-bound and
   auto-rickshaw limits before they ask. (60 s)
3. **Live Feed** → **Start feed** → **Surge Cyber Towers**. Watch
   V/C cross 1.0, severe count rise, bottlenecks badge update.
   Note the SIMULATED label. (45 s)
4. **Incidents** → the surge incident is already there (or Evaluate).
   Acknowledge it. Show evidence snapshot + SLA. (30 s)
5. **Approvals** → **Create drafts from Webster** → submit one.
   Try to approve it yourself — button disabled, and the API 403s.
   Sign out, login `engineer2@`, approve, apply. (60 s)
6. Sign out, login `admin@` → **Audit Log** → filter
   `recommendation.applied`. Before/after timings are in the entry.
   (30 s)
7. Close on `/ready` and `/metrics` if asked about operations.

**Fallbacks:** model slow → samples are bundled, no network needed
after first load; WebGPU absent → WASM automatically; DB down →
local demo mode + honest label; feed won't start → check Engineer
role. Never improvise a number — if a step fails, narrate the
degraded contract, which is itself a feature.
