import React, { useMemo } from 'react';
import { SignalRecommendation, SimResult } from '../types';
import { Download, Printer } from 'lucide-react';
import {
  PageHeader,
  Stat,
  SeverityChip,
  ProvenanceTag,
  EmptyState,
  fmtInt,
  fmtDateIST,
  fmtTimeIST,
} from './ui';

interface ReportsViewProps {
  recommendations: SignalRecommendation[];
  simResults: SimResult[];
}

const splitLabel = (t: SignalRecommendation['current_timing']) =>
  `N ${t.north_green}s · S ${t.south_green}s · E ${t.east_green}s · W ${t.west_green}s`;

export const ReportsView: React.FC<ReportsViewProps> = ({
  recommendations,
  simResults,
}) => {
  const generatedAt = useMemo(() => new Date(), []);

  const exportCSV = () => {
    const headers = [
      'Intersection ID',
      'Intersection Name',
      'Current North Split (s)',
      'Current South Split (s)',
      'Current East Split (s)',
      'Current West Split (s)',
      'Recommended North Split (s)',
      'Recommended South Split (s)',
      'Recommended East Split (s)',
      'Recommended West Split (s)',
      'Before Avg Delay (s)',
      'After Avg Delay (s)',
      'Delay Reduction (%)',
      'Rationale',
    ];

    const rows = recommendations.map((rec) => {
      const sim = simResults.find((s) => s.intersection_id === rec.intersection_id);
      return [
        rec.intersection_id,
        `"${rec.intersection_name}"`,
        rec.current_timing.north_green,
        rec.current_timing.south_green,
        rec.current_timing.east_green,
        rec.current_timing.west_green,
        rec.recommended_timing.north_green,
        rec.recommended_timing.south_green,
        rec.recommended_timing.east_green,
        rec.recommended_timing.west_green,
        // No simulation result -> blank cells, never invented figures.
        sim ? sim.before_avg_delay_sec : '',
        sim ? sim.after_avg_delay_sec : '',
        sim ? sim.delay_change_pct : '',
        `"${rec.rationale.replace(/"/g, '""')}"`,
      ].join(',');
    });

    const csvContent = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'UrbanFlow_Signal_Timing_Recommendations_Hyderabad.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handlePrint = () => {
    window.print();
  };

  // Summary figures derived from the report's own rows (display only).
  const matchedSims = recommendations
    .map((rec) => simResults.find((s) => s.intersection_id === rec.intersection_id))
    .filter((s): s is SimResult => Boolean(s));
  const avgDelayChange =
    matchedSims.length > 0
      ? Math.round(
          matchedSims.reduce((acc, s) => acc + s.delay_change_pct, 0) / matchedSims.length,
        )
      : null;
  const avgThroughputChange =
    matchedSims.length > 0
      ? Math.round(
          matchedSims.reduce((acc, s) => acc + s.throughput_change_pct, 0) / matchedSims.length,
        )
      : null;
  const syntheticCount = recommendations.filter((r) => r.synthetic_input_flag).length;

  return (
    <div className="space-y-6">
      <div className="print:hidden">
        <PageHeader
          eyebrow="Professional reporting"
          title="Signal Timing Recommendation Report"
          description="Formal technician handoff sheets with Webster splits, before/after delay estimates, and confidence scores."
          actions={
            <>
              <button
                type="button"
                onClick={exportCSV}
                className="uf-btn uf-btn-primary"
                aria-label="Download signal timing recommendations as CSV"
              >
                <Download className="h-3.5 w-3.5" aria-hidden />
                Download CSV Packet
              </button>
              <button
                type="button"
                onClick={handlePrint}
                className="uf-btn"
                aria-label="Print this report"
              >
                <Printer className="h-3.5 w-3.5" aria-hidden />
                Print Report
              </button>
            </>
          }
        />
      </div>

      {/* Report document */}
      <article className="uf-panel" aria-label="Signal timing recommendation report document">
        {/* Document header */}
        <header className="border-b border-line px-6 py-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="uf-eyebrow">UrbanFlow AI · Hyderabad</div>
              <h3 className="mt-1.5 text-lg font-semibold tracking-tight text-paper">
                Signal Timing Recommendations — Technician Handoff
              </h3>
              <p className="uf-num mt-1 text-xs text-steel">
                Generated {fmtDateIST(generatedAt)} · {fmtTimeIST(generatedAt)} IST
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <ProvenanceTag kind="estimated" label="Webster model estimate" />
              <ProvenanceTag kind="simulated" label="Simulated outcomes" />
              {syntheticCount > 0 && (
                <ProvenanceTag
                  kind="synthetic"
                  label={`${syntheticCount} synthetic input${syntheticCount === 1 ? '' : 's'}`}
                />
              )}
            </div>
          </div>
          <p className="mt-3 max-w-3xl text-xs leading-relaxed text-steel">
            Recommended splits are Webster calculations from the loaded records; delay, queue and
            throughput changes are simulation estimates, not field measurements. Traffic-engineer
            review is required before any cabinet deployment.
          </p>
        </header>

        {recommendations.length === 0 ? (
          <EmptyState
            title="No recommendations to report"
            detail="Load a dataset and run signal optimization first — the handoff report is generated from those recommendations."
          />
        ) : (
          <>
            {/* Summary metrics */}
            <section aria-label="Report summary" className="border-b border-line-soft">
              <div className="grid grid-cols-1 divide-y divide-line-soft sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4">
                <div className="px-6 py-4 lg:border-r lg:border-line-soft">
                  <Stat
                    label="Junctions in report"
                    value={fmtInt(recommendations.length)}
                    detail={`${fmtInt(matchedSims.length)} with simulation outcomes`}
                  />
                </div>
                <div className="px-6 py-4 lg:border-r lg:border-line-soft">
                  <Stat
                    label="Mean delay change"
                    value={avgDelayChange === null ? '—' : `${avgDelayChange}%`}
                    detail="Simulated, averaged across reported junctions"
                    severity={avgDelayChange !== null && avgDelayChange < 0 ? 'low' : 'neutral'}
                  />
                </div>
                <div className="px-6 py-4 lg:border-r lg:border-line-soft">
                  <Stat
                    label="Mean throughput change"
                    value={
                      avgThroughputChange === null
                        ? '—'
                        : `${avgThroughputChange > 0 ? '+' : ''}${avgThroughputChange}%`
                    }
                    detail="Simulated, averaged across reported junctions"
                    severity={
                      avgThroughputChange !== null && avgThroughputChange > 0 ? 'low' : 'neutral'
                    }
                  />
                </div>
                <div className="px-6 py-4">
                  <Stat
                    label="Synthetic inputs"
                    value={fmtInt(syntheticCount)}
                    unit={`of ${recommendations.length}`}
                    detail="Junctions whose turning ratios or counts are synthetic estimates"
                    severity={syntheticCount > 0 ? 'moderate' : 'low'}
                  />
                </div>
              </div>
            </section>

            {/* Recommendations summary table */}
            <section aria-label="Recommendations summary" className="border-b border-line-soft">
              <div className="px-6 pb-1 pt-5">
                <div className="uf-eyebrow">Section 01</div>
                <h4 className="uf-title mt-0.5">Recommendations at a glance</h4>
              </div>
              <div className="overflow-x-auto px-2 py-2">
                <table className="uf-table">
                  <thead>
                    <tr>
                      <th scope="col">Intersection</th>
                      <th scope="col">Critical movement</th>
                      <th scope="col">Current split</th>
                      <th scope="col">Recommended split (Webster)</th>
                      <th scope="col" className="num">Cycle</th>
                      <th scope="col">Confidence</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recommendations.map((rec) => (
                      <tr key={rec.intersection_id}>
                        <td>
                          <span className="font-medium">{rec.intersection_name}</span>
                          <span className="uf-num block text-[11px] text-faint">
                            {rec.intersection_id}
                          </span>
                        </td>
                        <td>{rec.critical_movement}</td>
                        <td className="uf-num whitespace-nowrap text-xs">
                          {splitLabel(rec.current_timing)}
                        </td>
                        <td className="uf-num whitespace-nowrap text-xs font-semibold text-signal">
                          {splitLabel(rec.recommended_timing)}
                        </td>
                        <td className="num whitespace-nowrap">
                          {rec.current_timing.total_cycle_sec}s →{' '}
                          {rec.recommended_timing.total_cycle_sec}s
                        </td>
                        <td>
                          <span className="flex flex-wrap items-center gap-1.5">
                            <SeverityChip
                              severity={
                                rec.confidence === 'High'
                                  ? 'low'
                                  : rec.confidence === 'Medium'
                                    ? 'moderate'
                                    : 'high'
                              }
                              label={rec.confidence}
                            />
                            {rec.synthetic_input_flag && <ProvenanceTag kind="synthetic" />}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Per-junction handoff sheets */}
            <section aria-label="Per-junction handoff sheets">
              <div className="px-6 pb-1 pt-5">
                <div className="uf-eyebrow">Section 02</div>
                <h4 className="uf-title mt-0.5">Junction handoff sheets</h4>
              </div>
              <div className="divide-y divide-line-soft">
                {recommendations.map((rec, idx) => {
                  const sim = simResults.find((s) => s.intersection_id === rec.intersection_id);
                  const approaches = [
                    { name: 'North', current: rec.current_timing.north_green, next: rec.recommended_timing.north_green },
                    { name: 'South', current: rec.current_timing.south_green, next: rec.recommended_timing.south_green },
                    { name: 'East', current: rec.current_timing.east_green, next: rec.recommended_timing.east_green },
                    { name: 'West', current: rec.current_timing.west_green, next: rec.recommended_timing.west_green },
                  ];
                  return (
                    <section
                      key={rec.intersection_id}
                      aria-label={`Handoff sheet for ${rec.intersection_name}`}
                      className="break-inside-avoid px-6 py-5"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5">
                        <h5 className="text-[15px] font-semibold text-paper">
                          <span className="uf-num mr-2 text-xs text-faint">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          {rec.intersection_name}
                          <span className="uf-num ml-2 text-[11px] font-normal text-faint">
                            {rec.intersection_id}
                          </span>
                        </h5>
                        <span className="flex flex-wrap items-center gap-1.5">
                          {rec.synthetic_input_flag && <ProvenanceTag kind="synthetic" />}
                          <SeverityChip
                            severity={
                              rec.confidence === 'High'
                                ? 'low'
                                : rec.confidence === 'Medium'
                                  ? 'moderate'
                                  : 'high'
                            }
                            label={`Confidence: ${rec.confidence}`}
                          />
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-steel">
                        Critical Approach Leg: {rec.critical_movement}
                        {rec.corridor_coordination && (
                          <> · Corridor coordination: {rec.corridor_coordination}</>
                        )}
                      </p>

                      <div className="mt-4 grid grid-cols-1 gap-6 lg:grid-cols-2">
                        {/* Timing table */}
                        <div>
                          <h6 className="uf-eyebrow mb-2">
                            Green splits — current vs recommended
                          </h6>
                          <table className="uf-table">
                            <thead>
                              <tr>
                                <th scope="col">Approach</th>
                                <th scope="col" className="num">Current</th>
                                <th scope="col" className="num">Recommended</th>
                                <th scope="col" className="num">Change</th>
                              </tr>
                            </thead>
                            <tbody>
                              {approaches.map((a) => (
                                <tr key={a.name}>
                                  <td>{a.name}</td>
                                  <td className="num">{a.current}s</td>
                                  <td className="num font-semibold text-signal">{a.next}s</td>
                                  <td className="num">
                                    {a.next - a.current > 0 ? '+' : ''}
                                    {a.next - a.current}s
                                  </td>
                                </tr>
                              ))}
                              <tr>
                                <td className="font-medium">Total cycle</td>
                                <td className="num">{rec.current_timing.total_cycle_sec}s</td>
                                <td className="num font-semibold text-signal">
                                  {rec.recommended_timing.total_cycle_sec}s
                                </td>
                                <td className="num">
                                  {rec.recommended_timing.total_cycle_sec -
                                    rec.current_timing.total_cycle_sec >
                                  0
                                    ? '+'
                                    : ''}
                                  {rec.recommended_timing.total_cycle_sec -
                                    rec.current_timing.total_cycle_sec}
                                  s
                                </td>
                              </tr>
                            </tbody>
                          </table>
                          <p className="uf-num mt-2 text-[11px] text-faint">
                            Yellow {rec.recommended_timing.yellow_sec}s · All-red{' '}
                            {rec.recommended_timing.all_red_sec}s (recommended plan)
                          </p>
                        </div>

                        {/* Simulation outcomes */}
                        <div>
                          <h6 className="uf-eyebrow mb-2 flex items-center gap-2">
                            Simulation outcomes
                            <ProvenanceTag kind="simulated" />
                          </h6>
                          {sim ? (
                            <table className="uf-table">
                              <thead>
                                <tr>
                                  <th scope="col">Metric</th>
                                  <th scope="col" className="num">Before</th>
                                  <th scope="col" className="num">After</th>
                                  <th scope="col" className="num">Change</th>
                                </tr>
                              </thead>
                              <tbody>
                                <tr>
                                  <td>Estimated avg delay</td>
                                  <td className="num">{sim.before_avg_delay_sec}s</td>
                                  <td className="num font-semibold text-paper">
                                    {sim.after_avg_delay_sec}s
                                  </td>
                                  <td className="num text-sev-low">{sim.delay_change_pct}%</td>
                                </tr>
                                <tr>
                                  <td>Max queue</td>
                                  <td className="num">{sim.before_max_queue_veh} veh</td>
                                  <td className="num font-semibold text-paper">
                                    {sim.after_max_queue_veh} veh
                                  </td>
                                  <td className="num text-sev-low">{sim.queue_change_pct}%</td>
                                </tr>
                                <tr>
                                  <td>Throughput</td>
                                  <td className="num">{sim.before_throughput_vpm} veh/min</td>
                                  <td className="num font-semibold text-paper">
                                    {sim.after_throughput_vpm} veh/min
                                  </td>
                                  <td className="num text-sev-low">
                                    +{sim.throughput_change_pct}%
                                  </td>
                                </tr>
                              </tbody>
                            </table>
                          ) : (
                            <p className="text-xs leading-relaxed text-steel">
                              No simulation outcome is available for this junction; the split above
                              is the Webster calculation only.
                            </p>
                          )}
                        </div>
                      </div>

                      <p className="mt-4 max-w-4xl border-l-2 border-line pl-3.5 text-[13px] italic leading-relaxed text-steel">
                        {rec.rationale}
                      </p>
                    </section>
                  );
                })}
              </div>
            </section>

            <footer className="border-t border-line px-6 py-4">
              <p className="text-[11px] leading-relaxed text-faint">
                End of report · {fmtInt(recommendations.length)} junction
                {recommendations.length === 1 ? '' : 's'} · Generated {fmtDateIST(generatedAt)}{' '}
                {fmtTimeIST(generatedAt)} IST · Methodology, assumptions and limitations are
                documented under Assumptions &amp; Guardrails.
              </p>
            </footer>
          </>
        )}
      </article>
    </div>
  );
};
