import React, { useState, useEffect } from 'react';
import { SimResult, SignalRecommendation } from '../types';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
} from 'recharts';
import { AlertTriangle } from 'lucide-react';
import { EmptyState, PageHeader, Panel, ProvenanceTag } from './ui';

/**
 * Scenario experimentation workspace. Every number here is simulated —
 * the provenance tag is in the header, on each panel, and in the
 * methodology note. Delta chips are sign-aware: a regression renders
 * red, it is never dressed up as an improvement.
 */

interface SimulationViewProps {
  simResults: SimResult[];
  recommendations: SignalRecommendation[];
}

const CHART_TOOLTIP = {
  backgroundColor: '#19212c',
  border: '1px solid #232e3d',
  borderRadius: '4px',
  color: '#e8ebef',
  fontSize: '12px',
} as const;

const BEFORE = '#e5484d'; /* sev-critical */
const AFTER = '#3d9d74'; /* sev-low */

/**
 * Sign-aware delta chip. `lowerIsBetter` for delay/queue; throughput is
 * the reverse. Zero is neutral.
 */
const DeltaChip: React.FC<{ pct: number; lowerIsBetter: boolean }> = ({ pct, lowerIsBetter }) => {
  const improved = lowerIsBetter ? pct < 0 : pct > 0;
  const regressed = lowerIsBetter ? pct > 0 : pct < 0;
  const cls = improved ? 'uf-sev-low' : regressed ? 'uf-sev-critical' : 'uf-sev-neutral';
  const label = improved ? 'improvement' : regressed ? 'regression' : 'no change';
  return (
    <span className={`uf-chip ${cls}`} aria-label={`${pct > 0 ? '+' : ''}${pct}% (${label})`}>
      {pct > 0 ? `+${pct}` : pct}% · {label}
    </span>
  );
};

const MetricReadout: React.FC<{
  label: string;
  before: number;
  after: number;
  unit: string;
  pct: number;
  lowerIsBetter: boolean;
}> = ({ label, before, after, unit, pct, lowerIsBetter }) => (
  <div className="min-w-0 px-5 py-4">
    <div className="uf-eyebrow">{label}</div>
    <div className="mt-2 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
      <span className="uf-num text-sm text-faint line-through decoration-sev-critical/60">
        {before} {unit}
      </span>
      <span className="text-faint" aria-hidden>
        →
      </span>
      <span className="uf-kpi">
        {after}
        <span className="ml-1 text-xs font-normal text-faint">{unit}</span>
      </span>
    </div>
    <div className="mt-2.5">
      <DeltaChip pct={pct} lowerIsBetter={lowerIsBetter} />
    </div>
    <p className="mt-2 text-[11px] text-faint">Before: current timing · After: recommended split</p>
  </div>
);

export const SimulationView: React.FC<SimulationViewProps> = ({
  simResults,
  recommendations,
}) => {
  const [selectedIntId, setSelectedIntId] = useState<string>(
    simResults[0]?.intersection_id || 'HYD-INT-01'
  );

  useEffect(() => {
    if (simResults.length > 0 && !simResults.some((s) => s.intersection_id === selectedIntId)) {
      setSelectedIntId(simResults[0].intersection_id);
    }
  }, [simResults, selectedIntId]);

  const activeSim = simResults.find((s) => s.intersection_id === selectedIntId) || simResults[0];
  const activeRec = recommendations.find((r) => r.intersection_id === activeSim?.intersection_id);

  if (!activeSim) {
    return (
      <div className="uf-page">
        <PageHeader
          eyebrow="Scenario experimentation"
          title="Before vs after queue & delay simulation"
          provenance="simulated"
        />
        <Panel pad={false}>
          <EmptyState
            title="No simulation results yet"
            detail="The queue simulation runs on loaded traffic records and a signal recommendation. Load data first — simulated outcomes are never shown without the scenario that produced them."
          />
        </Panel>
      </div>
    );
  }

  const greens = activeRec
    ? ([
        { name: 'North', before: activeRec.current_timing.north_green, after: activeRec.recommended_timing.north_green },
        { name: 'South', before: activeRec.current_timing.south_green, after: activeRec.recommended_timing.south_green },
        { name: 'East', before: activeRec.current_timing.east_green, after: activeRec.recommended_timing.east_green },
        { name: 'West', before: activeRec.current_timing.west_green, after: activeRec.recommended_timing.west_green },
      ] as const)
    : [];

  return (
    <div className="uf-page">
      <PageHeader
        eyebrow="Scenario experimentation"
        title="Before vs after queue & delay simulation"
        description="Lightweight per-approach queue model evaluating delay, queue clearance and throughput under the current timing versus the recommended Webster split."
        provenance="simulated"
        provenanceLabel="All results simulated"
      />

      {/* Mandatory disclaimer */}
      <div
        role="note"
        className="mb-5 flex items-start gap-3 rounded-md border border-[rgba(217,164,65,0.45)] bg-[rgba(217,164,65,0.07)] px-4 py-3.5"
      >
        <AlertTriangle className="mt-0.5 h-4 w-4 flex-none text-sev-moderate" aria-hidden />
        <p className="text-xs leading-relaxed text-steel">
          <strong className="text-paper">Mandatory notice:</strong> results are estimates from a
          simplified queue simulation and do not guarantee real-world traffic improvement.
          Historical arrivals and saturation flow parameters are used for desktop evaluation only.
        </p>
        <ProvenanceTag kind="simulated" />
      </div>

      {/* Junction selector */}
      <div className="mb-5 flex flex-wrap items-center gap-2" role="group" aria-label="Select junction">
        <label htmlFor="sim-junction-select" className="uf-eyebrow mr-1">
          Scenario junction
        </label>
        <select
          id="sim-junction-select"
          className="uf-select"
          value={activeSim.intersection_id}
          onChange={(e) => setSelectedIntId(e.target.value)}
        >
          {simResults.map((s) => (
            <option key={s.intersection_id} value={s.intersection_id}>
              {s.intersection_name}
            </option>
          ))}
        </select>
        <div className="flex flex-wrap gap-1.5">
          {simResults.map((s) => {
            const isSelected = s.intersection_id === selectedIntId;
            return (
              <button
                key={s.intersection_id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setSelectedIntId(s.intersection_id)}
                className={`uf-btn px-2.5 py-1.5 text-xs ${isSelected ? 'border-signal text-signal' : ''}`}
              >
                {s.intersection_name}
              </button>
            );
          })}
        </div>
      </div>

      {/* Scenario summary */}
      <Panel
        eyebrow="Scenario summary"
        title={activeSim.intersection_name}
        actions={<ProvenanceTag kind="simulated" />}
      >
        {activeRec ? (
          <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_auto]">
            <div>
              <p className="text-xs leading-relaxed text-steel">
                Current equal-split timing versus the recommended Webster split at a{' '}
                <span className="uf-num text-paper">
                  {activeRec.recommended_timing.total_cycle_sec}s
                </span>{' '}
                cycle. Critical movement:{' '}
                <span className="font-medium text-paper">{activeRec.critical_movement}</span> ·
                recommendation confidence{' '}
                <span className="font-medium text-paper">{activeRec.confidence}</span>.
                {activeRec.synthetic_input_flag &&
                  ' Input demand for this junction is synthetic demo data.'}
              </p>
              {activeRec.synthetic_input_flag && (
                <p className="mt-2">
                  <ProvenanceTag kind="synthetic" label="Input demand: synthetic" />
                </p>
              )}
            </div>
            <table className="uf-table w-auto" aria-label="Green split under test">
              <thead>
                <tr>
                  <th scope="col">Approach</th>
                  <th scope="col" className="num">Before</th>
                  <th scope="col" className="num">After</th>
                </tr>
              </thead>
              <tbody>
                {greens.map((g) => (
                  <tr key={g.name}>
                    <td>{g.name}</td>
                    <td className="num">{g.before}s</td>
                    <td className="num font-semibold text-paper">{g.after}s</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-xs leading-relaxed text-steel">
            No matching signal recommendation was supplied for this junction, so the timing under
            test cannot be stated here. The simulated outcomes below still carry their simulated
            provenance.
          </p>
        )}
      </Panel>

      {/* Before / after readout */}
      <Panel
        eyebrow="Before / after"
        title="Simulated outcome"
        pad={false}
        className="mt-5"
        actions={<ProvenanceTag kind="simulated" />}
      >
        <div className="grid divide-y divide-line-soft sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          <MetricReadout
            label="Average vehicle delay"
            before={activeSim.before_avg_delay_sec}
            after={activeSim.after_avg_delay_sec}
            unit="sec"
            pct={activeSim.delay_change_pct}
            lowerIsBetter
          />
          <MetricReadout
            label="Maximum queue length"
            before={activeSim.before_max_queue_veh}
            after={activeSim.after_max_queue_veh}
            unit="veh"
            pct={activeSim.queue_change_pct}
            lowerIsBetter
          />
          <MetricReadout
            label="Average throughput"
            before={activeSim.before_throughput_vpm}
            after={activeSim.after_throughput_vpm}
            unit="veh/min"
            pct={activeSim.throughput_change_pct}
            lowerIsBetter={false}
          />
        </div>
      </Panel>

      {/* Charts */}
      <div className="mt-5 grid gap-5 xl:grid-cols-2">
        <Panel
          eyebrow="Peak window"
          title="Cumulative simulated delay"
          actions={<ProvenanceTag kind="simulated" />}
        >
          <p className="mb-3 text-xs leading-relaxed text-steel">
            Cumulative sum of per-period average delay (seconds per vehicle) under current timing
            versus the recommended split. A shallower slope means delay accumulating more slowly —
            this is a cumulative curve, not an instantaneous delay reading.
          </p>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={activeSim.timeSeries} margin={{ top: 8, right: 16, left: 4, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="time" tickLine={false} axisLine={false} dy={4} />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(val: number) => `${val}s`}
                  domain={[0, 'auto']}
                />
                <Tooltip
                  contentStyle={CHART_TOOLTIP}
                  formatter={(value: any, name: any) => [
                    `${value} seconds (cumulative)`,
                    name === 'Current timing (before)'
                      ? 'Current timing (before)'
                      : 'Recommended timing (after)',
                  ]}
                />
                <Legend
                  verticalAlign="bottom"
                  align="center"
                  iconType="plainline"
                  wrapperStyle={{ paddingTop: '14px', fontSize: '12px', color: '#a3aebc' }}
                />
                <Line
                  type="monotone"
                  dataKey="before_delay_sec"
                  stroke={BEFORE}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4, fill: BEFORE }}
                  name="Current timing (before)"
                />
                <Line
                  type="monotone"
                  dataKey="after_delay_sec"
                  stroke={AFTER}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4, fill: AFTER }}
                  name="Recommended timing (after)"
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel
          eyebrow="Peak window"
          title="Simulated queue length"
          actions={<ProvenanceTag kind="simulated" />}
        >
          <p className="mb-3 text-xs leading-relaxed text-steel">
            Total queued vehicles across approaches per period. Queues discharge when approach
            capacity exceeds demand and are capped at approach storage (~20 vehicles per lane);
            excess demand is unserved, not an infinitely long queue.
          </p>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={activeSim.timeSeries} margin={{ top: 8, right: 16, left: 4, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="time" tickLine={false} axisLine={false} dy={4} />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(val: number) => `${val}`}
                  domain={[0, 'auto']}
                />
                <Tooltip
                  contentStyle={CHART_TOOLTIP}
                  formatter={(value: any, name: any) => [
                    `${value} vehicles queued`,
                    name === 'Current timing (before)'
                      ? 'Current timing (before)'
                      : 'Recommended timing (after)',
                  ]}
                />
                <Legend
                  verticalAlign="bottom"
                  align="center"
                  iconType="plainline"
                  wrapperStyle={{ paddingTop: '14px', fontSize: '12px', color: '#a3aebc' }}
                />
                <Line
                  type="monotone"
                  dataKey="before_queue_veh"
                  stroke={BEFORE}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4, fill: BEFORE }}
                  name="Current timing (before)"
                />
                <Line
                  type="monotone"
                  dataKey="after_queue_veh"
                  stroke={AFTER}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4, fill: AFTER }}
                  name="Recommended timing (after)"
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      {/* Active junction comparison table */}
      <Panel
        eyebrow="Comparison"
        title={`Before vs after — ${activeSim.intersection_name}`}
        pad={false}
        className="mt-5"
        actions={<ProvenanceTag kind="simulated" />}
      >
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Simulation comparison summary">
          <table className="uf-table">
            <caption className="sr-only">
              Simulated performance metrics before and after the recommended timing
            </caption>
            <thead>
              <tr>
                <th scope="col">Performance metric</th>
                <th scope="col" className="num">Current timing (before)</th>
                <th scope="col" className="num">Recommended timing (after)</th>
                <th scope="col">Delta</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Average vehicle delay</td>
                <td className="num">{activeSim.before_avg_delay_sec} sec</td>
                <td className="num font-semibold text-paper">{activeSim.after_avg_delay_sec} sec</td>
                <td>
                  <DeltaChip pct={activeSim.delay_change_pct} lowerIsBetter />
                </td>
              </tr>
              <tr>
                <td>Maximum queue length</td>
                <td className="num">{activeSim.before_max_queue_veh} vehicles</td>
                <td className="num font-semibold text-paper">{activeSim.after_max_queue_veh} vehicles</td>
                <td>
                  <DeltaChip pct={activeSim.queue_change_pct} lowerIsBetter />
                </td>
              </tr>
              <tr>
                <td>Intersection throughput</td>
                <td className="num">{activeSim.before_throughput_vpm} veh/min</td>
                <td className="num font-semibold text-paper">{activeSim.after_throughput_vpm} veh/min</td>
                <td>
                  <DeltaChip pct={activeSim.throughput_change_pct} lowerIsBetter={false} />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </Panel>

      {/* All junctions */}
      <Panel
        eyebrow="Network view"
        title="Simulated results — all junctions"
        pad={false}
        className="mt-5"
        actions={<ProvenanceTag kind="simulated" />}
      >
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Simulated results for all junctions">
          <table className="uf-table">
            <caption className="sr-only">
              Simulated delay, queue and throughput change per junction
            </caption>
            <thead>
              <tr>
                <th scope="col">Junction</th>
                <th scope="col" className="num">Delay before → after</th>
                <th scope="col">Delay Δ</th>
                <th scope="col" className="num">Max queue before → after</th>
                <th scope="col">Queue Δ</th>
                <th scope="col" className="num">Throughput before → after</th>
                <th scope="col">Throughput Δ</th>
              </tr>
            </thead>
            <tbody>
              {simResults.map((s) => {
                const isSelected = s.intersection_id === selectedIntId;
                return (
                  <tr key={s.intersection_id} className={isSelected ? 'bg-graphite-750' : undefined}>
                    <td>
                      <button
                        type="button"
                        onClick={() => setSelectedIntId(s.intersection_id)}
                        aria-pressed={isSelected}
                        className={`text-left font-medium hover:text-signal ${isSelected ? 'text-signal' : 'text-paper'}`}
                      >
                        {s.intersection_name}
                      </button>
                      <span className="uf-num block text-[11px] text-faint">{s.intersection_id}</span>
                    </td>
                    <td className="num">
                      {s.before_avg_delay_sec}s →{' '}
                      <span className="font-semibold text-paper">{s.after_avg_delay_sec}s</span>
                    </td>
                    <td>
                      <DeltaChip pct={s.delay_change_pct} lowerIsBetter />
                    </td>
                    <td className="num">
                      {s.before_max_queue_veh} →{' '}
                      <span className="font-semibold text-paper">{s.after_max_queue_veh}</span> veh
                    </td>
                    <td>
                      <DeltaChip pct={s.queue_change_pct} lowerIsBetter />
                    </td>
                    <td className="num">
                      {s.before_throughput_vpm} →{' '}
                      <span className="font-semibold text-paper">{s.after_throughput_vpm}</span>{' '}
                      veh/min
                    </td>
                    <td>
                      <DeltaChip pct={s.throughput_change_pct} lowerIsBetter={false} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>

      {/* Methodology */}
      <Panel eyebrow="Methodology" title="Queue model & delay terms" className="mt-5">
        <div className="grid gap-6 text-xs leading-relaxed text-steel md:grid-cols-2">
          <div>
            <p className="uf-inset uf-num px-3 py-2.5 text-[11.5px] leading-relaxed text-paper">
              capacity = lanes × 28 veh/min × (green ÷ cycle)
              <br />
              queue<sub>t+1</sub> = clamp(queue<sub>t</sub> + demand − capacity, 0, 20 × lanes)
              <br />
              delay = 18 + 55·ln(1 + V/C) + min(45, 1.2 × queue ÷ lanes)
            </p>
            <ul className="mt-3 list-disc space-y-1.5 pl-4">
              <li>Queues are tracked per approach and delay is demand-weighted, so reallocating green between approaches can change the result even at a constant cycle.</li>
              <li>The delay expression is a uniform term (18s) plus a logarithmic overflow term in V/C plus a per-lane queue term — a simplified two-part approximation in the spirit of Webster/HCM delay, not a calibrated HCM model.</li>
              <li>Saturation flow is assumed at 28 veh/min per lane for every approach; no field calibration is applied.</li>
            </ul>
          </div>
          <div>
            <h4 className="uf-eyebrow">Limits</h4>
            <ul className="mt-2 list-disc space-y-1.5 pl-4">
              <li>Arrivals are the loaded historical records, replayed deterministically — no stochastic arrivals, incidents, weather or driver behaviour.</li>
              <li>Queue storage is capped at ~20 vehicles per lane; demand beyond storage is treated as unserved rather than spilling back upstream.</li>
              <li>Pedestrian phases, turning conflicts, downstream blockage and corridor offsets are not simulated.</li>
              <li>Where the input demand is synthetic demo data, the simulated outcome inherits that status — it demonstrates the method, it does not measure the junction.</li>
            </ul>
          </div>
        </div>
      </Panel>
    </div>
  );
};
