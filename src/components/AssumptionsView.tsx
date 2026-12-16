import React from 'react';
import { ShieldAlert } from 'lucide-react';
import { PageHeader, Panel, SeverityChip, ProvenanceTag, type Provenance } from './ui';

const TOC = [
  { id: 'assumptions-provenance', label: '01 · Data sources & provenance' },
  { id: 'assumptions-formulas', label: '02 · Calculation methods' },
  { id: 'assumptions-model', label: '03 · Model assumptions' },
  { id: 'assumptions-limitations', label: '04 · Limitations & guardrails' },
  { id: 'assumptions-licence', label: '05 · Licence notes' },
] as const;

const PROVENANCE_ROWS: {
  kind: Provenance | null;
  label: string;
  detail: React.ReactNode;
}[] = [
  {
    kind: 'observed',
    label: 'Measured',
    detail: (
      <>
        YOLO11n vehicle counts from images you upload or the bundled real photos; density/green
        derived by Formula 00.
      </>
    ),
  },
  {
    kind: 'synthetic',
    label: 'Synthetic',
    detail: (
      <>
        The 6 demo junctions and their 24-hour records (banner-labelled, is_demo in DB). Upload
        real counts to replace them.
      </>
    ),
  },
  {
    kind: 'simulated',
    label: 'Simulated',
    detail: (
      <>
        The Live Feed is a peak-pattern telemetry simulator, not field sensors; every payload and
        the UI say so. Its breaches create real incidents through the real workflow.
      </>
    ),
  },
  {
    kind: 'ai',
    label: 'Estimate',
    detail: (
      <>
        Optional Gemini vision opinion and AI insights text — labelled, never the primary
        measurement, 503 without a key.
      </>
    ),
  },
  {
    kind: null,
    label: 'Workflow is real',
    detail: (
      <>
        bcrypt + JWT auth, server-enforced RBAC, incident lifecycle with SLA escalation, approval
        segregation of duties, append-only audit. Without a database the app says so and offers
        labelled local demo mode instead of fake auth.
      </>
    ),
  },
  {
    kind: null,
    label: 'Known limits',
    detail: (
      <>
        Occluded counts are a lower bound; no auto-rickshaw class in COCO; PCE capacity constant
        needs field calibration; AGPL-3.0 model licence.
      </>
    ),
  },
];

interface FormulaEntry {
  id: string;
  tag: string;
  context: string;
  title: string;
  expressions: string[];
  description: string;
  variables?: { symbol: string; meaning: string }[];
  provenance?: Provenance;
}

const FORMULAS: FormulaEntry[] = [
  {
    id: 'formula-00',
    tag: 'Formula 00 · Phase 1',
    context: 'Measured, not estimated',
    title: 'Image Density from YOLO11n Vehicle Counts',
    expressions: ['density = clamp( PCE / (lanes x 10), 0, 1 ) · green = 10 + density x 50'],
    description:
      'YOLO11n (ONNX, in-browser) counts bicycle/car/motorcycle/bus/truck. PCE weights: bicycle 0.3, motorcycle 0.5, car 1.0, bus/truck 2.5. Capacity assumes ~60 m of visible approach at ~6 m jam spacing per PCE = 10 PCE per lane in frame. This is snapshot occupancy, not flow rate, and in dense occluded queues the count is a lower bound. COCO has no auto-rickshaw class. Model weights are Ultralytics YOLO11 under AGPL-3.0; commercial use needs an Ultralytics enterprise licence. The optional Gemini density is a labelled secondary opinion and never feeds timing.',
    provenance: 'observed',
  },
  {
    id: 'formula-01',
    tag: 'Formula 01',
    context: 'Cycle Determination',
    title: "Webster's Optimum Signal Cycle Length (C_opt)",
    expressions: ['C_opt = (1.5 * L + 5) / (1 - Y)'],
    description:
      'Calculates the minimum delay cycle length based on total lost time per cycle (L) and total critical flow ratio (Y).',
    variables: [
      { symbol: 'L', meaning: 'Total lost time per cycle = Σ l_i + R (default: 8 sec)' },
      { symbol: 'Y', meaning: 'Sum of critical phase ratios = Σ (q_i / s_i)' },
      { symbol: 'q_i', meaning: 'Critical approach demand volume (veh/hr)' },
      { symbol: 's_i', meaning: 'Saturation flow rate = 1,680 veh/hr/lane (28 vpm)' },
    ],
    provenance: 'estimated',
  },
  {
    id: 'formula-02',
    tag: 'Formula 02',
    context: 'Phase Allocation',
    title: 'Webster Proportional Green Split Allocation (g_i)',
    expressions: ['g_i = ( y_i / Y ) * ( C_opt - L )'],
    description:
      "Distributes available effective green time among signal phases proportional to each approach leg's critical volume ratio (y_i).",
    variables: [
      { symbol: 'g_i', meaning: 'Effective green time allocated to phase i' },
      { symbol: 'y_i', meaning: 'Phase flow ratio = q_i / s_i' },
      { symbol: 'Guardrails', meaning: 'Enforced min 15s green, max 65s green' },
    ],
    provenance: 'estimated',
  },
  {
    id: 'formula-03',
    tag: 'Formula 03',
    context: 'Bottleneck Analysis',
    title: 'Volume-to-Capacity Ratio (V/C or X_i)',
    expressions: ['X_i = V_i / c_i = V_i / ( s_i * (g_i / C) )'],
    description:
      'Measures degree of saturation for approach leg i. Ratios exceeding 0.85 indicate severe congestion risk.',
    variables: [
      { symbol: 'V_i', meaning: 'Approach hourly volume (veh/hr)' },
      { symbol: 'c_i', meaning: 'Approach effective capacity = s_i * (g_i / C)' },
      { symbol: 'X_i ≥ 0.90', meaning: 'Flags severe intersection bottleneck' },
    ],
    provenance: 'estimated',
  },
  {
    id: 'formula-04',
    tag: 'Formula 04',
    context: 'Delay Simulation',
    title: 'Webster Two-Term Vehicle Delay Model (d)',
    expressions: ['d = [ C*(1-λ)² / 2*(1-λ*X) ] + [ X² / 2*q*(1-X) ]'],
    description:
      'Computes average delay per vehicle (seconds) as the sum of uniform red-phase delay (Term 1) and random arrival queue delay (Term 2).',
    variables: [
      { symbol: 'λ', meaning: 'Green time ratio = g_i / C' },
      { symbol: 'X', meaning: 'Degree of saturation = V_i / c_i' },
      { symbol: 'q', meaning: 'Arrival rate in vehicles per second = V_i / 3600' },
    ],
    provenance: 'simulated',
  },
  {
    id: 'formula-05',
    tag: 'Formula 05',
    context: 'Time-Series Microsimulation',
    title: 'Shockwave Queue Accumulation & Peak Delay Graphing (Q_t, D_cum,t)',
    expressions: [
      'Q_t = max(0, Q_t-1 + (V_t - c_eff) * Δt)',
      'D_cum,t = D_cum,t-1 + (d_t + (Q_t * Δt) / c_eff)',
    ],
    description:
      'Simulates minute-by-minute queue shockwaves during peak demand periods. When minute demand (V_t) exceeds capacity (c_eff), excess vehicles queue into Q_t, driving up cumulative delay (D_cum,t) plotted on the simulation chart.',
    provenance: 'simulated',
  },
];

const MODEL_ASSUMPTIONS = [
  {
    title: 'Recurrent Traffic Demand',
    detail:
      'Historical traffic counts (vehicles/min) are assumed to represent typical recurrent demand patterns for similar day-of-week and time-of-day windows.',
  },
  {
    title: 'Saturation Flow Parameters',
    detail:
      'Saturation flow rate is modeled at 28 vehicles/minute/lane (1,680 vehicles/hour/lane) assuming standard dry weather and urban passenger car equivalents.',
  },
  {
    title: 'Webster Signal Optimization',
    detail:
      'Green times are reallocated proportionally based on critical movement volume-to-capacity ratios, bound by minimum (15s) and maximum (65s) green constraints.',
  },
  {
    title: 'Simplified Queue Dynamics',
    detail:
      'Queue length and delay are calculated using a 2-term Webster delay formula with M/M/1-style platoon clearance approximations.',
  },
];

const GUARDRAILS: { title: string; detail: string }[] = [
  {
    title: 'Offline Analysis Only:',
    detail:
      'This tool produces offline signal timing recommendations for traffic technicians. It does NOT interface with or control live traffic signal hardware in real time.',
  },
  {
    title: 'No Guaranteed Improvements:',
    detail:
      'Performance metrics (delay, queue length, throughput) are estimates generated from a simplified queue model and do not guarantee exact real-world results.',
  },
  {
    title: 'Synthetic Data Flag:',
    detail:
      'Turning ratios and corridor linkages may rely on synthetic estimates where field counts were unavailable. Field audits should precede signal cabinet updates.',
  },
  {
    title: 'Weather & Incident Variance:',
    detail:
      'Unplanned roadwork or severe weather conditions will alter actual saturation flows and require manual timing overrides.',
  },
];

export const AssumptionsView: React.FC = () => {
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Methodology transparency"
        title="System Assumptions & Engineering Guardrails"
        description="Full technical transparency regarding mathematical formulas, simulation parameters, and operational boundaries."
      />

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
        {/* Contents */}
        <nav aria-label="Methodology document contents" className="uf-panel lg:sticky lg:top-6">
          <div className="border-b border-line-soft px-4 py-3">
            <span className="uf-eyebrow">Contents</span>
          </div>
          <ul className="py-1.5">
            {TOC.map((item) => (
              <li key={item.id}>
                <a
                  href={`#${item.id}`}
                  className="uf-num block px-4 py-2 text-[11.5px] text-steel hover:bg-graphite-750 hover:text-paper"
                >
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
          <p className="border-t border-line-soft px-4 py-3 text-[11px] leading-relaxed text-faint">
            Webster &amp; HCM 2016 standards. Every figure elsewhere in UrbanFlow traces back to a
            method on this page.
          </p>
        </nav>

        <div className="min-w-0 space-y-6">
          {/* 01 — Provenance */}
          <section id="assumptions-provenance" className="scroll-mt-6">
            <Panel
              eyebrow="Section 01"
              title="What is real, synthetic, and simulated"
              pad={false}
            >
              <div className="overflow-x-auto">
                <table className="uf-table">
                  <thead>
                    <tr>
                      <th scope="col">Data class</th>
                      <th scope="col">Provenance</th>
                      <th scope="col">What it means in this system</th>
                    </tr>
                  </thead>
                  <tbody>
                    {PROVENANCE_ROWS.map((row) => (
                      <tr key={row.label}>
                        <td className="whitespace-nowrap font-medium">{row.label}</td>
                        <td>
                          {row.kind ? (
                            <ProvenanceTag kind={row.kind} />
                          ) : (
                            <SeverityChip severity="neutral" label="System" dot={false} />
                          )}
                        </td>
                        <td className="leading-relaxed">{row.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          </section>

          {/* 02 — Formulas */}
          <section id="assumptions-formulas" className="scroll-mt-6">
            <Panel
              eyebrow="Section 02 · Webster & HCM 2016 Standards"
              title="Traffic Signal Engineering & Optimization Formulas"
              pad={false}
            >
              <div className="divide-y divide-line-soft">
                {FORMULAS.map((formula) => (
                  <article key={formula.id} id={formula.id} className="scroll-mt-6 px-5 py-5">
                    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
                      <span className="uf-num text-[11px] font-semibold uppercase tracking-[0.12em] text-signal">
                        {formula.tag}
                      </span>
                      <span className="flex items-center gap-2.5">
                        <span className="text-[11px] text-faint">{formula.context}</span>
                        {formula.provenance && <ProvenanceTag kind={formula.provenance} />}
                      </span>
                    </div>
                    <h4 className="mt-1.5 text-sm font-semibold text-paper">{formula.title}</h4>

                    <div
                      className={`mt-3 grid grid-cols-1 gap-2.5 ${
                        formula.expressions.length > 1 ? 'sm:grid-cols-2' : ''
                      }`}
                    >
                      {formula.expressions.map((expr) => (
                        <p
                          key={expr}
                          className="uf-inset uf-num px-4 py-3 text-center text-[13px] font-semibold text-paper"
                        >
                          {expr}
                        </p>
                      ))}
                    </div>

                    <p className="mt-3 max-w-3xl text-[13px] leading-relaxed text-steel">
                      {formula.description}
                    </p>

                    {formula.variables && (
                      <dl className="mt-3 max-w-3xl space-y-1.5 border-l-2 border-line pl-3.5">
                        {formula.variables.map((v) => (
                          <div key={v.symbol} className="flex flex-wrap gap-x-2 text-xs">
                            <dt className="uf-num font-semibold text-paper">{v.symbol}</dt>
                            <dd className="text-steel">= {v.meaning}</dd>
                          </div>
                        ))}
                      </dl>
                    )}
                  </article>
                ))}
              </div>
            </Panel>
          </section>

          {/* 03 — Model assumptions */}
          <section id="assumptions-model" className="scroll-mt-6">
            <Panel eyebrow="Section 03" title="Key Modeling Assumptions" pad={false}>
              <ol className="divide-y divide-line-soft">
                {MODEL_ASSUMPTIONS.map((assumption, idx) => (
                  <li key={assumption.title} className="flex gap-4 px-5 py-4">
                    <span className="uf-num flex-none text-sm font-semibold text-faint">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <div>
                      <h4 className="text-[13px] font-semibold text-paper">{assumption.title}</h4>
                      <p className="mt-0.5 max-w-3xl text-[13px] leading-relaxed text-steel">
                        {assumption.detail}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            </Panel>
          </section>

          {/* 04 — Limitations */}
          <section id="assumptions-limitations" className="scroll-mt-6">
            <Panel
              eyebrow="Section 04"
              title="Constraints & Operational Disclaimers"
              actions={<ShieldAlert className="h-4 w-4 text-sev-moderate" aria-hidden />}
            >
              <ul className="space-y-3">
                {GUARDRAILS.map((guardrail) => (
                  <li
                    key={guardrail.title}
                    className="max-w-3xl text-[13px] leading-relaxed text-steel"
                  >
                    <strong className="font-semibold text-paper">{guardrail.title}</strong>{' '}
                    {guardrail.detail}
                  </li>
                ))}
              </ul>
            </Panel>
          </section>

          {/* 05 — Licence */}
          <section id="assumptions-licence" className="scroll-mt-6">
            <Panel eyebrow="Section 05" title="Licence Notes">
              <div className="max-w-3xl space-y-3 text-[13px] leading-relaxed text-steel">
                <p>
                  <strong className="font-semibold text-paper">Detection model:</strong> model
                  weights are Ultralytics YOLO11 under AGPL-3.0; commercial use needs an
                  Ultralytics enterprise licence (see Formula 00).
                </p>
                <p>
                  <strong className="font-semibold text-paper">AI estimates:</strong> the optional
                  Gemini vision opinion and AI insights text are labelled estimates, never the
                  primary measurement, and return 503 without a key.
                </p>
                <p>
                  <strong className="font-semibold text-paper">Demo data:</strong> the 6 demo
                  junctions and their 24-hour records are synthetic and banner-labelled; upload
                  real counts to replace them before operational use.
                </p>
              </div>
            </Panel>
          </section>
        </div>
      </div>
    </div>
  );
};
