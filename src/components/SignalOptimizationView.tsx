import React, { useState, useMemo, useEffect } from 'react';
import { SignalRecommendation, TrafficRecord } from '../types';
import { calculateTimePeriodGreenSplits } from '../utils/signalOptimizer';
import { Compass, Sliders } from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import {
  EmptyState,
  PageHeader,
  Panel,
  ProvenanceTag,
  SeverityChip,
  severityFromVc,
} from './ui';

/**
 * Traffic-engineering workspace. Junction selector, directional demand
 * (peak V/C per approach, derived from the records handed in), current
 * vs recommended green splits scaled to the cycle, the Webster method
 * stated plainly, and every junction's recommendation in one table.
 * Recommendations are model estimates; demo demand is synthetic where
 * the recommendation's synthetic_input_flag says so.
 */

interface SignalOptimizationViewProps {
  recommendations: SignalRecommendation[];
  records?: TrafficRecord[];
  onCycleTimeChange?: (cycleSec: number) => void;
}

const APPROACHES = [
  { key: 'North' as const, name: 'North approach', greenKey: 'north_green' as const },
  { key: 'South' as const, name: 'South approach', greenKey: 'south_green' as const },
  { key: 'East' as const, name: 'East approach', greenKey: 'east_green' as const },
  { key: 'West' as const, name: 'West approach', greenKey: 'west_green' as const },
];

/** Saturation flow assumed by the optimizer: 28 veh/min per lane. */
const SATURATION_VPM_PER_LANE = 28;

const CHART_TOOLTIP = {
  backgroundColor: '#19212c',
  border: '1px solid #232e3d',
  borderRadius: '4px',
  color: '#e8ebef',
  fontSize: '12px',
} as const;

const DeltaChip: React.FC<{ delta: number; unit?: string }> = ({ delta, unit = 's' }) => {
  if (delta === 0) return <span className="uf-chip uf-sev-neutral">±0{unit}</span>;
  return (
    <span className={`uf-chip ${delta > 0 ? 'uf-sev-low' : 'uf-sev-high'}`}>
      {delta > 0 ? `+${delta}` : delta}
      {unit}
    </span>
  );
};

export const SignalOptimizationView: React.FC<SignalOptimizationViewProps> = ({
  recommendations,
  records = [],
}) => {
  const [selectedIntId, setSelectedIntId] = useState<string>(
    recommendations[0]?.intersection_id || 'HYD-INT-01'
  );
  const [cycleTime, setCycleTime] = useState<number>(120);

  // Auto-sync selected ID if recommendations change (e.g. after CSV upload)
  useEffect(() => {
    if (recommendations.length > 0 && !recommendations.some((r) => r.intersection_id === selectedIntId)) {
      setSelectedIntId(recommendations[0].intersection_id);
    }
  }, [recommendations, selectedIntId]);

  const selectedRec = recommendations.find((r) => r.intersection_id === selectedIntId) || recommendations[0];

  const timeSeriesData = useMemo(() => {
    if (!records || records.length === 0 || !selectedIntId) return [];
    return calculateTimePeriodGreenSplits(records, selectedIntId, cycleTime);
  }, [records, selectedIntId, cycleTime]);

  /**
   * Peak directional demand for the selected junction, derived from the
   * records passed in (same peak-per-approach grouping the optimizer
   * uses). V/C = peak veh/min ÷ (lanes × 28 veh/min saturation flow).
   * Approaches with no records are reported as missing, never invented.
   */
  const demand = useMemo(() => {
    const peak = new Map<string, { vpm: number; lanes: number; road: string }>();
    for (const r of records) {
      if (r.intersection_id !== selectedIntId) continue;
      const key = r.approach
        ? r.approach.charAt(0).toUpperCase() + r.approach.slice(1).toLowerCase()
        : 'North';
      const cur = peak.get(key);
      if (!cur) {
        peak.set(key, { vpm: r.vehicles_per_minute, lanes: r.lanes || 2, road: r.road_name || '' });
      } else if (r.vehicles_per_minute > cur.vpm) {
        cur.vpm = r.vehicles_per_minute;
        cur.lanes = r.lanes || cur.lanes;
        if (r.road_name) cur.road = r.road_name;
      }
    }
    return APPROACHES.map((a) => {
      const d = peak.get(a.key);
      if (!d) return { ...a, present: false as const };
      const capacity = Math.max(1, d.lanes * SATURATION_VPM_PER_LANE);
      return {
        ...a,
        present: true as const,
        peakVpm: d.vpm,
        lanes: d.lanes,
        road: d.road,
        capacity,
        vc: d.vpm / capacity,
      };
    });
  }, [records, selectedIntId]);

  if (!selectedRec) {
    return (
      <div className="uf-page">
        <PageHeader
          eyebrow="Signal engineering · Webster method"
          title="Signal timing optimization"
          provenance="estimated"
        />
        <Panel pad={false}>
          <EmptyState
            title="No signal recommendations yet"
            detail="Load traffic data first — recommendations are computed from approach demand, so there is nothing defensible to show until records exist."
          />
        </Panel>
      </div>
    );
  }

  const currentG = selectedRec.current_timing;
  const recG = selectedRec.recommended_timing;
  const maxVc = Math.max(1, ...demand.map((d) => (d.present ? d.vc : 0)));

  return (
    <div className="uf-page">
      <PageHeader
        eyebrow="Signal engineering · Webster method"
        title="Signal timing optimization"
        description="Critical-movement green split allocation balancing volume-to-capacity ratios under fixed-cycle constraints. Before and after are shown side by side, scaled to the cycle, so the change is readable at a glance."
        provenance="estimated"
        provenanceLabel="Recommendations: model estimate"
        actions={
          selectedRec.synthetic_input_flag ? (
            <ProvenanceTag kind="synthetic" label="Demo demand: synthetic" />
          ) : undefined
        }
      />

      {/* Junction selector */}
      <div className="mb-5 flex flex-wrap items-center gap-2" role="group" aria-label="Select junction">
        <label htmlFor="junction-select" className="uf-eyebrow mr-1">
          Junction
        </label>
        <select
          id="junction-select"
          className="uf-select"
          value={selectedRec.intersection_id}
          onChange={(e) => setSelectedIntId(e.target.value)}
        >
          {recommendations.map((rec) => (
            <option key={rec.intersection_id} value={rec.intersection_id}>
              {rec.intersection_name}
            </option>
          ))}
        </select>
        <div className="flex flex-wrap gap-1.5">
          {recommendations.map((rec) => {
            const isSelected = rec.intersection_id === selectedIntId;
            return (
              <button
                key={rec.intersection_id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setSelectedIntId(rec.intersection_id)}
                className={`uf-btn px-2.5 py-1.5 text-xs ${isSelected ? 'border-signal text-signal' : ''}`}
              >
                {rec.intersection_name}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          {/* Directional demand */}
          <Panel
            eyebrow="Directional demand"
            title={`${selectedRec.intersection_name} — peak V/C by approach`}
            actions={
              selectedRec.synthetic_input_flag ? (
                <ProvenanceTag kind="synthetic" />
              ) : (
                <ProvenanceTag kind="observed" label="From loaded records" />
              )
            }
          >
            <div className="space-y-3.5">
              {demand.map((d) =>
                d.present ? (
                  <div key={d.key}>
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs">
                      <span className="w-32 flex-none font-medium text-paper">{d.name}</span>
                      {d.road && <span className="text-faint">{d.road}</span>}
                      <span className="uf-num ml-auto text-steel">
                        peak {Math.round(d.peakVpm)} veh/min · {d.lanes} lanes · capacity{' '}
                        {d.capacity} veh/min
                      </span>
                      <SeverityChip severity={severityFromVc(d.vc)} label={`V/C ${d.vc.toFixed(2)}`} />
                    </div>
                    <div
                      className="mt-1.5 h-2 w-full bg-graphite-950"
                      role="img"
                      aria-label={`${d.name} volume to capacity ratio ${d.vc.toFixed(2)}`}
                    >
                      <div
                        className="h-full"
                        style={{
                          width: `${Math.min(100, (d.vc / maxVc) * 100)}%`,
                          background: `var(--color-sev-${severityFromVc(d.vc)})`,
                        }}
                      />
                    </div>
                  </div>
                ) : (
                  <div key={d.key} className="flex items-baseline gap-3 text-xs">
                    <span className="w-32 flex-none font-medium text-paper">{d.name}</span>
                    <span className="text-faint">No records for this approach — demand not shown rather than assumed.</span>
                  </div>
                )
              )}
            </div>
            <p className="mt-4 border-t border-line-soft pt-3 text-[11px] leading-relaxed text-steel">
              V/C = peak demand ÷ (lanes × {SATURATION_VPM_PER_LANE} veh/min saturation flow per
              lane), the same saturation assumption the optimizer uses. Critical movement:{' '}
              <span className="font-medium text-paper">{selectedRec.critical_movement}</span>.
            </p>
          </Panel>

          {/* Current vs recommended, side by side */}
          <Panel
            eyebrow="Before / after"
            title="Current vs recommended green split"
            actions={<ProvenanceTag kind="estimated" />}
          >
            <div className="grid gap-6 sm:grid-cols-2">
              {(
                [
                  { label: 'Current timing', timing: currentG, accent: false },
                  { label: 'Recommended split (Webster)', timing: recG, accent: true },
                ] as const
              ).map((col) => (
                <div key={col.label}>
                  <div className="flex items-baseline justify-between border-b border-line-soft pb-2">
                    <h4 className={`text-[13px] font-semibold ${col.accent ? 'text-signal' : 'text-paper'}`}>
                      {col.label}
                    </h4>
                    <span className="uf-num text-xs text-steel">
                      cycle {col.timing.total_cycle_sec}s
                    </span>
                  </div>
                  <div className="mt-3 space-y-3">
                    {APPROACHES.map((a) => {
                      const green = col.timing[a.greenKey];
                      const delta = recG[a.greenKey] - currentG[a.greenKey];
                      return (
                        <div key={a.key}>
                          <div className="flex items-baseline gap-2 text-xs">
                            <span className="text-steel">{a.name}</span>
                            <span className="uf-num ml-auto font-semibold text-paper">
                              {green}s green
                            </span>
                            {col.accent && <DeltaChip delta={delta} />}
                          </div>
                          <div
                            className="mt-1 h-2 w-full bg-graphite-950"
                            role="img"
                            aria-label={`${col.label}, ${a.name}: ${green} seconds of ${col.timing.total_cycle_sec} second cycle`}
                          >
                            <div
                              className={`h-full ${col.accent ? 'bg-signal' : 'bg-graphite-700'}`}
                              style={{
                                width: `${Math.min(100, (green / col.timing.total_cycle_sec) * 100)}%`,
                              }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <p className="uf-num mt-3 border-t border-line-soft pt-2 text-[11px] text-faint">
                    yellow {col.timing.yellow_sec}s/phase · all-red {col.timing.all_red_sec}s/phase
                    · bars scaled to the {col.timing.total_cycle_sec}s cycle
                  </p>
                </div>
              ))}
            </div>
            <div className="mt-5 grid gap-4 border-t border-line-soft pt-4 md:grid-cols-2">
              <div>
                <h4 className="uf-eyebrow">Optimization rationale</h4>
                <p className="mt-1.5 text-xs leading-relaxed text-steel">{selectedRec.rationale}</p>
              </div>
              <div>
                <h4 className="uf-eyebrow">Corridor offset suggestion</h4>
                <p className="mt-1.5 text-xs leading-relaxed text-steel">
                  {selectedRec.corridor_coordination}
                </p>
              </div>
            </div>
            <p className="mt-4 text-[11px] leading-relaxed text-faint">
              Estimated delay impact is not computed in this view — it is evaluated in the
              Simulation module, where the before/after result is labelled simulated. No delay
              saving is claimed here.
            </p>
          </Panel>
        </div>

        {/* Right rail: configurator + method */}
        <div className="space-y-5">
          <Panel
            eyebrow="Cycle configurator"
            title="Signal cycle"
            actions={<Sliders className="h-4 w-4 text-faint" aria-hidden />}
          >
            <label htmlFor="cycle-length" className="flex items-baseline justify-between text-xs text-steel">
              <span>Total cycle length</span>
              <span className="uf-num font-semibold text-paper">{cycleTime} seconds</span>
            </label>
            <input
              id="cycle-length"
              type="range"
              min="60"
              max="180"
              step="10"
              value={cycleTime}
              onChange={(e) => setCycleTime(Number(e.target.value))}
              className="mt-2 w-full accent-signal"
              aria-label="Total cycle length in seconds"
            />
            <div className="uf-num flex justify-between text-[10px] text-faint">
              <span>60s min</span>
              <span>120s standard</span>
              <span>180s max</span>
            </div>
            <dl className="mt-4 space-y-1.5 border-t border-line-soft pt-3 text-xs">
              <div className="flex justify-between">
                <dt className="text-steel">Lost time (yellow + all-red)</dt>
                <dd className="uf-num text-paper">16 sec</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-steel">Available green budget</dt>
                <dd className="uf-num font-semibold text-sev-low">{cycleTime - 16} sec</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-steel">Min green constraint</dt>
                <dd className="uf-num text-paper">15 sec</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-steel">Recommendation confidence</dt>
                <dd>
                  <SeverityChip
                    severity={
                      selectedRec.confidence === 'High'
                        ? 'low'
                        : selectedRec.confidence === 'Medium'
                          ? 'moderate'
                          : 'high'
                    }
                    label={selectedRec.confidence}
                  />
                </dd>
              </div>
            </dl>
            <p className="mt-3 text-[11px] leading-relaxed text-faint">
              The slider re-computes the 24-hour directional splits below at the chosen cycle. The
              recommended split above is the optimizer's {recG.total_cycle_sec}s-cycle result.
            </p>
          </Panel>

          <Panel eyebrow="Method" title="Webster green split">
            <p className="uf-inset uf-num px-3 py-2.5 text-[11.5px] leading-relaxed text-paper">
              y<sub>i</sub> = peak demand<sub>i</sub> ÷ (lanes<sub>i</sub> ×{' '}
              {SATURATION_VPM_PER_LANE} veh/min)
              <br />
              g<sub>i</sub> = (C − L) × y<sub>i</sub> ÷ Σy, clamped 15–65s
            </p>
            <ul className="mt-3 list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-steel">
              <li>C is the cycle length; L is lost time — 4 phases × (3s yellow + 1s all-red) = 16s.</li>
              <li>Green is split in proportion to each approach's flow ratio y, then clamped to 15–65s and re-normalised so the splits sum to the green budget.</li>
              <li>Current timing is the equal-split baseline (green budget ÷ 4 per approach), not a field-measured controller plan.</li>
              <li>Demand is the peak recorded veh/min per approach; a single peak snapshot drives the split, so off-peak periods get their own splits in the 24-hour view below.</li>
              <li>Pedestrian minima, turning-movement conflicts and downstream spillback are not modelled.</li>
            </ul>
          </Panel>
        </div>
      </div>

      {/* 24-hour directional splits */}
      <Panel
        eyebrow="24-hour directional splits"
        title={`Recommended green by time of day — ${selectedRec.intersection_name}`}
        className="mt-5"
        actions={
          <span className="flex items-center gap-3">
            <Compass className="h-4 w-4 text-faint" aria-hidden />
            <span className="uf-num text-xs text-steel">
              {timeSeriesData.length} time periods · {cycleTime}s cycle
            </span>
          </span>
        }
      >
        {timeSeriesData.length === 0 ? (
          <EmptyState
            title="No historical traffic data for this junction"
            detail="Directional splits are computed per time period from loaded records. Without records for this junction there is nothing to plot."
          />
        ) : (
          <div className="grid gap-6 md:grid-cols-2">
            {APPROACHES.map((app) => {
              const vals = timeSeriesData.map((d) => d[app.key]);
              const avgVal = vals.length > 0 ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : 0;
              const maxVal = vals.length > 0 ? Math.max(...vals) : 0;
              const minVal = vals.length > 0 ? Math.min(...vals) : 0;
              return (
                <div key={app.key} className="uf-inset px-4 py-3.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h4 className="text-[13px] font-semibold text-paper">{app.name}</h4>
                    <p className="uf-num text-[11px] text-steel">
                      avg <span className="font-semibold text-paper">{avgVal}s</span> · peak{' '}
                      <span className="font-semibold text-paper">{maxVal}s</span> · min{' '}
                      <span className="font-semibold text-paper">{minVal}s</span>
                    </p>
                  </div>
                  <div className="mt-2 h-44 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={timeSeriesData} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} />
                        <XAxis dataKey="time" tickLine={false} axisLine={false} dy={4} />
                        <YAxis
                          tickLine={false}
                          axisLine={false}
                          tickFormatter={(val: number) => `${val}s`}
                          domain={[0, 'auto']}
                        />
                        <Tooltip
                          contentStyle={CHART_TOOLTIP}
                          cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                          formatter={(val: any) => [`${val} seconds (green)`, app.name]}
                          labelFormatter={(label: any) => `Time of day: ${label}`}
                        />
                        <Bar dataKey={app.key} fill="#6b93c4" maxBarSize={18} name={app.name} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Panel>

      {/* All junctions */}
      <Panel
        eyebrow="Network view"
        title="Recommendations — all junctions"
        pad={false}
        className="mt-5"
        actions={<ProvenanceTag kind="estimated" />}
      >
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Recommendations for all junctions">
          <table className="uf-table">
            <caption className="sr-only">
              Recommended green split per junction, with change from current timing
            </caption>
            <thead>
              <tr>
                <th scope="col">Junction</th>
                <th scope="col">Critical movement</th>
                <th scope="col">Confidence</th>
                <th scope="col" className="num">Cycle</th>
                {APPROACHES.map((a) => (
                  <th key={a.key} scope="col" className="num">
                    {a.key} green
                  </th>
                ))}
                <th scope="col">Input</th>
              </tr>
            </thead>
            <tbody>
              {recommendations.map((rec) => {
                const isSelected = rec.intersection_id === selectedIntId;
                return (
                  <tr key={rec.intersection_id} className={isSelected ? 'bg-graphite-750' : undefined}>
                    <td>
                      <button
                        type="button"
                        onClick={() => setSelectedIntId(rec.intersection_id)}
                        aria-pressed={isSelected}
                        className={`text-left font-medium hover:text-signal ${isSelected ? 'text-signal' : 'text-paper'}`}
                      >
                        {rec.intersection_name}
                      </button>
                      <span className="uf-num block text-[11px] text-faint">{rec.intersection_id}</span>
                    </td>
                    <td>{rec.critical_movement}</td>
                    <td>
                      <SeverityChip
                        severity={rec.confidence === 'High' ? 'low' : rec.confidence === 'Medium' ? 'moderate' : 'high'}
                        label={rec.confidence}
                      />
                    </td>
                    <td className="num">{rec.recommended_timing.total_cycle_sec}s</td>
                    {APPROACHES.map((a) => {
                      const delta = rec.recommended_timing[a.greenKey] - rec.current_timing[a.greenKey];
                      return (
                        <td key={a.key} className="num">
                          <span className="font-semibold text-paper">
                            {rec.recommended_timing[a.greenKey]}s
                          </span>{' '}
                          <span className={delta > 0 ? 'text-sev-low' : delta < 0 ? 'text-sev-high' : 'text-faint'}>
                            ({delta > 0 ? `+${delta}` : delta})
                          </span>
                        </td>
                      );
                    })}
                    <td>
                      {rec.synthetic_input_flag ? (
                        <ProvenanceTag kind="synthetic" />
                      ) : (
                        <ProvenanceTag kind="observed" label="Loaded records" />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
};
