import React from 'react';
import {
  TrafficRecord,
  PeakPeriodInfo,
  BottleneckItem,
  SimResult,
} from '../types';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import {
  AlertTriangle,
  ArrowUpRight,
  Camera,
  SlidersHorizontal,
} from 'lucide-react';
import {
  PageHeader,
  Panel,
  Stat,
  SeverityChip,
  ProvenanceTag,
  EmptyState,
  severityFromCongestion,
  severityFromVc,
  fmtInt,
  fmtVc,
  type Severity,
} from './ui';

interface OverviewDashboardProps {
  records: TrafficRecord[];
  peaks: PeakPeriodInfo[];
  bottlenecks: BottleneckItem[];
  bottleneckCount: number;
  simResults: SimResult[];
  onNavigateToTab: (tab: any) => void;
}

const CHART_TOOLTIP = {
  backgroundColor: '#19212c',
  border: '1px solid #232e3d',
  borderRadius: '6px',
  color: '#e8ebef',
  fontSize: '12px',
} as const;

const SEV_HEX: Record<string, string> = {
  critical: '#e5484d',
  high: '#e07b39',
  moderate: '#d9a441',
  low: '#3d9d74',
  info: '#6b93c4',
  neutral: '#6e7b8c',
};

export const OverviewDashboard: React.FC<OverviewDashboardProps> = ({
  records,
  peaks,
  bottlenecks,
  bottleneckCount,
  simResults,
  onNavigateToTab,
}) => {
  /* ---- Demand series (existing aggregations, unchanged) ---- */
  const timeMap: Record<string, { time: string; totalVpm: number; count: number }> = {};
  records.forEach((r) => {
    if (!timeMap[r.timestamp]) {
      timeMap[r.timestamp] = { time: r.timestamp, totalVpm: 0, count: 0 };
    }
    timeMap[r.timestamp].totalVpm += r.vehicles_per_minute;
    timeMap[r.timestamp].count += 1;
  });

  const volumeSeries = Object.values(timeMap)
    .sort((a, b) => a.time.localeCompare(b.time))
    .map((item) => ({
      time: item.time,
      avgVpm: Math.round(item.totalVpm / (item.count || 1)),
      totalVpm: item.totalVpm,
    }));

  const intMap: Record<string, { name: string; maxVpm: number; totalVpm: number; count: number }> = {};
  records.forEach((r) => {
    const id = r.intersection_id;
    const name = r.intersection_name || id;
    if (!intMap[id]) {
      intMap[id] = { name, maxVpm: 0, totalVpm: 0, count: 0 };
    }
    intMap[id].totalVpm += r.vehicles_per_minute;
    intMap[id].count += 1;
    if (r.vehicles_per_minute > intMap[id].maxVpm) {
      intMap[id].maxVpm = r.vehicles_per_minute;
    }
  });

  const intSeries = Object.values(intMap).map((item) => ({
    name: item.name.replace(' Junction', '').replace(' Flyover X Roads', ''),
    avgVpm: Math.round(item.totalVpm / (item.count || 1)),
    maxVpm: item.maxVpm,
  }));

  const dirMap: Record<string, number> = { North: 0, South: 0, East: 0, West: 0 };
  records.forEach((r) => {
    if (dirMap[r.approach] !== undefined) {
      dirMap[r.approach] += r.vehicles_per_minute;
    }
  });
  const dirTotal = Object.values(dirMap).reduce((a, b) => a + b, 0);
  const dirSeries = Object.entries(dirMap).map(([dir, total]) => ({
    name: dir,
    value: total,
    pct: dirTotal > 0 ? Math.round((total / dirTotal) * 100) : 0,
  }));

  /* ---- Network status derivations ---- */
  const topBottleneck = bottlenecks[0];
  const severeCount = bottlenecks.filter((b) => b.congestion_level === 'Severe').length;
  const highCount = bottlenecks.filter((b) => b.congestion_level === 'High').length;
  const moderateCount = bottlenecks.filter((b) => b.congestion_level === 'Moderate').length;
  const lowCount = bottlenecks.filter((b) => b.congestion_level === 'Low').length;
  const avgVc = bottlenecks.length
    ? bottlenecks.reduce((a, b) => a + b.vc_ratio, 0) / bottlenecks.length
    : null;
  const maxVc = bottlenecks.length ? Math.max(...bottlenecks.map((b) => b.vc_ratio)) : null;

  const status: { word: string; severity: Severity; note: string } =
    severeCount > 0
      ? {
          word: 'Critical congestion',
          severity: 'critical',
          note: `${severeCount} severe and ${highCount} high-congestion approach${severeCount + highCount === 1 ? '' : 'es'} require attention before the next peak window.`,
        }
      : highCount > 0
        ? {
            word: 'Congested',
            severity: 'high',
            note: `${highCount} high-congestion approach${highCount === 1 ? '' : 'es'} flagged; no approach is at severe level.`,
          }
        : bottlenecks.length > 0
          ? {
              word: 'Stable with watchpoints',
              severity: 'moderate',
              note: 'Flagged approaches are at moderate level or below; monitor through the peak windows.',
            }
          : {
              word: 'No bottlenecks flagged',
              severity: 'low',
              note: 'No approach in the current dataset crosses the bottleneck threshold.',
            };

  const alerts = [...bottlenecks]
    .filter((b) => b.congestion_level === 'Severe' || b.congestion_level === 'High')
    .sort((a, b) => b.vc_ratio - a.vc_ratio)
    .slice(0, 6);
  const riskRanking = [...bottlenecks].sort((a, b) => b.vc_ratio - a.vc_ratio).slice(0, 8);

  const timestamps = [...new Set(records.map((r) => r.timestamp))].sort();
  const intersectionCount = new Set(records.map((r) => r.intersection_id)).size;
  const approachCount = new Set(records.map((r) => `${r.intersection_id}|${r.approach}`)).size;
  const avgDemand = records.length
    ? Math.round(records.reduce((a, r) => a + r.vehicles_per_minute, 0) / records.length)
    : 0;
  const peakRecord = records.length
    ? records.reduce((a, r) => (r.vehicles_per_minute > a.vehicles_per_minute ? r : a), records[0])
    : null;
  const incidentCount = records.filter((r) => r.incident && r.incident !== 'None').length;

  /* ---- Simulation summary (existing aggregations, unchanged) ---- */
  const overallAvgDelayBefore = simResults.length > 0
    ? Math.round(simResults.reduce((acc, s) => acc + s.before_avg_delay_sec, 0) / simResults.length)
    : 0;
  const overallAvgDelayAfter = simResults.length > 0
    ? Math.round(simResults.reduce((acc, s) => acc + s.after_avg_delay_sec, 0) / simResults.length)
    : 0;
  const overallMaxQueueBefore = simResults.length > 0
    ? Math.max(...simResults.map((s) => s.before_max_queue_veh))
    : 0;
  const overallMaxQueueAfter = simResults.length > 0
    ? Math.max(...simResults.map((s) => s.after_max_queue_veh))
    : 0;
  const signedPct = (before: number, after: number) =>
    before > 0 ? Math.round(((after - before) / before) * 100) : 0;

  const opportunities = [...simResults]
    .map((s) => ({ ...s, delayGain: s.before_avg_delay_sec - s.after_avg_delay_sec }))
    .sort((a, b) => b.delayGain - a.delayGain)
    .slice(0, 5);

  const distribution: { label: string; severity: Severity; count: number }[] = [
    { label: 'Severe', severity: 'critical', count: severeCount },
    { label: 'High', severity: 'high', count: highCount },
    { label: 'Moderate', severity: 'moderate', count: moderateCount },
    { label: 'Low', severity: 'low', count: lowCount },
  ];
  const distMax = Math.max(1, ...distribution.map((d) => d.count));

  return (
    <div className="uf-page">
      <PageHeader
        eyebrow="Network operations · Hyderabad metropolitan area"
        title="Metropolitan control center"
        description="Network status, critical congestion alerts and signal optimisation opportunities across the monitored signalised junctions."
        provenance="synthetic"
        provenanceLabel="Synthetic demo dataset"
        actions={
          <>
            <button type="button" className="uf-btn" onClick={() => onNavigateToTab('signal')}>
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />
              Signal optimisation
            </button>
            <button
              type="button"
              className="uf-btn uf-btn-primary"
              onClick={() => onNavigateToTab('image-analysis')}
            >
              <Camera className="h-3.5 w-3.5" aria-hidden />
              Image traffic analysis
            </button>
          </>
        }
      />

      {/* ---------- 1 · Operational status band ---------- */}
      <section
        aria-label="Network operational status"
        className="uf-panel mb-4 overflow-hidden"
        style={{ borderLeft: `3px solid ${SEV_HEX[status.severity]}` }}
      >
        <div className="grid gap-6 px-5 py-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <span className="uf-eyebrow">Network operational status</span>
              <SeverityChip severity={status.severity} label={status.word} />
            </div>
            <p className="mt-2.5 text-xl font-semibold tracking-tight text-paper">
              {topBottleneck
                ? `${topBottleneck.intersection_name} — ${topBottleneck.approach} approach is the critical constraint`
                : 'All monitored approaches are within capacity'}
            </p>
            <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-steel">{status.note}</p>
            <p className="uf-num mt-3 text-[11px] text-faint">
              {timestamps.length > 0
                ? `Dataset window ${timestamps[0]}–${timestamps[timestamps.length - 1]} · ${fmtInt(records.length)} records · ${intersectionCount} junctions · ${approachCount} approaches`
                : 'No traffic records loaded'}
              {' · '}not a live feed
            </p>
          </div>
          <dl className="grid grid-cols-3 gap-6 lg:gap-8">
            <Stat
              label="Bottlenecks"
              value={fmtInt(bottleneckCount)}
              severity={bottleneckCount > 0 ? status.severity : 'low'}
              detail={`${severeCount} severe · ${highCount} high`}
            />
            <Stat
              label="Mean V/C (flagged)"
              value={avgVc !== null ? fmtVc(avgVc) : '—'}
              severity={avgVc !== null ? severityFromVc(avgVc) : undefined}
              detail={maxVc !== null ? `Peak approach ${fmtVc(maxVc)}` : 'No flagged approaches'}
            />
            <Stat
              label="Avg demand"
              value={fmtInt(avgDemand)}
              unit="veh/min"
              detail={
                peakRecord
                  ? `Peak ${fmtInt(peakRecord.vehicles_per_minute)} veh/min at ${peakRecord.timestamp}`
                  : undefined
              }
            />
          </dl>
        </div>
      </section>

      {/* ---------- 2/3 · Alerts + risk (dominant) · stats rail ---------- */}
      <div className="grid items-start gap-4 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-8">
          <Panel
            eyebrow="Requires attention"
            title="Critical congestion alerts"
            actions={
              <button
                type="button"
                className="uf-btn uf-btn-ghost"
                onClick={() => onNavigateToTab('bottlenecks')}
              >
                All bottlenecks ({fmtInt(bottleneckCount)})
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
              </button>
            }
            pad={false}
          >
            {alerts.length === 0 ? (
              <EmptyState
                title="No critical or high-congestion alerts"
                detail="No approach in the current dataset is at severe or high congestion level."
              />
            ) : (
              <ul className="divide-y divide-line-soft">
                {alerts.map((b) => (
                  <li
                    key={`${b.intersection_id}-${b.approach}`}
                    className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5"
                  >
                    <AlertTriangle
                      className="h-4 w-4 flex-none"
                      style={{ color: SEV_HEX[severityFromCongestion(b.congestion_level)] }}
                      aria-hidden
                    />
                    <div className="min-w-0 flex-1 basis-56">
                      <p className="truncate text-[13px] font-medium text-paper">
                        {b.intersection_name}
                        <span className="text-steel"> · {b.approach} approach</span>
                      </p>
                      <p className="truncate text-xs text-steel">
                        {b.road_name}
                        {b.incident && b.incident !== 'None' ? ` · ${b.incident}` : ''}
                      </p>
                    </div>
                    <div className="uf-num text-right text-xs text-steel">
                      <span className="text-paper">{fmtVc(b.vc_ratio)}</span> V/C
                      <span className="mx-2 text-faint">|</span>
                      <span className="text-paper">{fmtInt(b.avg_delay_sec)}s</span> avg delay
                      <span className="mx-2 text-faint">|</span>
                      <span className="text-paper">{fmtInt(b.vehicles_per_min)}</span> veh/min
                    </div>
                    <SeverityChip
                      severity={severityFromCongestion(b.congestion_level)}
                      label={b.congestion_level}
                    />
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel
            eyebrow="Ranked by volume-to-capacity ratio"
            title="High-risk intersections"
            pad={false}
          >
            {riskRanking.length === 0 ? (
              <EmptyState
                title="No high-risk intersections"
                detail="The bottleneck analysis returned no flagged approaches for this dataset."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="uf-table">
                  <thead>
                    <tr>
                      <th scope="col">Rank</th>
                      <th scope="col">Intersection</th>
                      <th scope="col">Approach road</th>
                      <th scope="col" className="num">Demand</th>
                      <th scope="col" className="num">V/C</th>
                      <th scope="col" className="num">Delay</th>
                      <th scope="col">Congestion</th>
                    </tr>
                  </thead>
                  <tbody>
                    {riskRanking.map((b) => (
                      <tr key={`${b.intersection_id}-${b.approach}`}>
                        <td className="uf-num">#{b.rank}</td>
                        <td className="font-medium">{b.intersection_name}</td>
                        <td>
                          {b.road_name} <span className="text-faint">({b.approach})</span>
                        </td>
                        <td className="num">{fmtInt(b.vehicles_per_min)} veh/min</td>
                        <td
                          className="num font-semibold"
                          style={{ color: SEV_HEX[severityFromVc(b.vc_ratio)] }}
                        >
                          {fmtVc(b.vc_ratio)}
                        </td>
                        <td className="num">{fmtInt(b.avg_delay_sec)}s</td>
                        <td>
                          <SeverityChip
                            severity={severityFromCongestion(b.congestion_level)}
                            label={b.congestion_level}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>

        {/* Stats rail */}
        <div className="space-y-4 lg:col-span-4">
          <Panel eyebrow="Dataset demand" title="Demand summary">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-5">
              <Stat label="Junctions" value={fmtInt(intersectionCount)} detail="Signalised nodes in dataset" />
              <Stat label="Approaches" value={fmtInt(approachCount)} detail="Monitored arterial legs" />
              <Stat
                label="Avg demand"
                value={fmtInt(avgDemand)}
                unit="veh/min"
                detail="Across all observation windows"
              />
              <Stat
                label="Incident records"
                value={fmtInt(incidentCount)}
                severity={incidentCount > 0 ? 'high' : 'low'}
                detail="Records flagged with an incident"
              />
            </dl>
            {peakRecord && (
              <p className="mt-5 border-t border-line-soft pt-3.5 text-xs leading-relaxed text-steel">
                Highest single approach demand:{' '}
                <span className="uf-num text-paper">
                  {fmtInt(peakRecord.vehicles_per_minute)} veh/min
                </span>{' '}
                at {peakRecord.intersection_name || peakRecord.intersection_id} (
                {peakRecord.approach}) at <span className="uf-num">{peakRecord.timestamp}</span>.
              </p>
            )}
          </Panel>

          <Panel eyebrow="Flagged approaches" title="Network conditions">
            {bottlenecks.length === 0 ? (
              <p className="text-[13px] text-steel">No flagged approaches to distribute.</p>
            ) : (
              <ul className="space-y-3">
                {distribution.map((d) => (
                  <li key={d.label} className="flex items-center gap-3">
                    <span className="w-16 flex-none text-xs text-steel">{d.label}</span>
                    <span className="uf-inset h-2 flex-1 overflow-hidden" aria-hidden>
                      <span
                        className="block h-full"
                        style={{
                          width: `${(d.count / distMax) * 100}%`,
                          background: SEV_HEX[d.severity],
                        }}
                      />
                    </span>
                    <span className="uf-num w-8 flex-none text-right text-xs text-paper">
                      {d.count}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-5 border-t border-line-soft pt-4">
              <div className="uf-eyebrow mb-3">Directional demand split</div>
              <ul className="space-y-2.5">
                {dirSeries.map((d) => (
                  <li key={d.name} className="flex items-center gap-3 text-xs">
                    <span className="w-16 flex-none text-steel">{d.name}</span>
                    <span className="uf-inset h-1.5 flex-1 overflow-hidden" aria-hidden>
                      <span
                        className="block h-full bg-steel-blue"
                        style={{ width: `${d.pct}%` }}
                      />
                    </span>
                    <span className="uf-num w-10 flex-none text-right text-paper">{d.pct}%</span>
                  </li>
                ))}
              </ul>
            </div>
          </Panel>
        </div>
      </div>

      {/* ---------- 5/7 · Demand profile + historical peaks ---------- */}
      <div className="mt-4 grid items-start gap-4 lg:grid-cols-12">
        <Panel
          className="lg:col-span-8"
          eyebrow="Historical demand profile"
          title="Traffic volume by time of day"
          actions={<ProvenanceTag kind="synthetic" />}
        >
          {volumeSeries.length === 0 ? (
            <EmptyState title="No demand records" detail="Load a dataset to see the demand profile." />
          ) : (
            <>
              <p className="mb-3 text-xs text-steel">
                Average vehicles/minute across all monitored approaches at each observation time.
              </p>
              <div className="h-64 w-full" role="img" aria-label="Area chart of average vehicles per minute by time of day">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={volumeSeries} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="time" tickLine={false} axisLine={false} minTickGap={24} />
                    <YAxis tickLine={false} axisLine={false} />
                    <Tooltip contentStyle={CHART_TOOLTIP} labelStyle={{ color: '#a3aebc' }} />
                    <Area
                      type="monotone"
                      dataKey="avgVpm"
                      stroke="#e9a13b"
                      strokeWidth={2}
                      fill="#e9a13b"
                      fillOpacity={0.1}
                      name="Avg veh/min"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </>
          )}
        </Panel>

        <Panel className="lg:col-span-4" eyebrow="Peak analysis" title="Historical peak patterns">
          {peaks.length === 0 ? (
            <EmptyState title="No peak analysis" detail="Peak-period results are not available for this dataset." />
          ) : (
            <ul className="divide-y divide-line-soft">
              {peaks.map((p) => (
                <li key={`${p.periodName}-${p.timeRange}`} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-[13px] font-medium text-paper">{p.periodName}</span>
                    <span className="uf-num text-xs text-signal">{p.timeRange}</span>
                  </div>
                  <p className="uf-num mt-1 text-xs text-steel">
                    avg {fmtInt(p.avgVehiclesPerMin)} · max {fmtInt(p.maxVehiclesPerMin)} veh/min ·{' '}
                    {fmtInt(p.peakIntensityPct)}% intensity
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-steel">
                    Busiest: {p.busiestIntersection} — {p.busiestApproach} approach
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      {/* ---------- Intersection volumes + optimisation opportunities ---------- */}
      <div className="mt-4 grid items-start gap-4 lg:grid-cols-12">
        <Panel
          className="lg:col-span-7"
          eyebrow="Per-junction demand"
          title="Average vs peak volume by intersection"
          actions={<ProvenanceTag kind="synthetic" />}
        >
          {intSeries.length === 0 ? (
            <EmptyState title="No intersection data" detail="No records are available to compare junctions." />
          ) : (
            <>
              <div className="mb-3 flex flex-wrap gap-4 text-xs text-steel">
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-[2px] bg-steel-blue" aria-hidden /> Average veh/min
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-[2px] bg-sev-high" aria-hidden /> Peak veh/min
                </span>
              </div>
              <div className="h-60 w-full" role="img" aria-label="Bar chart comparing average and peak vehicles per minute by intersection">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={intSeries} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="name" tickLine={false} axisLine={false} interval={0} angle={-18} textAnchor="end" height={52} />
                    <YAxis tickLine={false} axisLine={false} />
                    <Tooltip contentStyle={CHART_TOOLTIP} cursor={{ fill: 'rgba(255,255,255,0.03)' }} />
                    <Bar dataKey="avgVpm" fill="#6b93c4" name="Avg veh/min" radius={[2, 2, 0, 0]} />
                    <Bar dataKey="maxVpm" fill="#e07b39" name="Peak veh/min" radius={[2, 2, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </>
          )}
        </Panel>

        <Panel
          className="lg:col-span-5"
          eyebrow="Webster green-split simulation"
          title="Signal optimisation opportunities"
          actions={<ProvenanceTag kind="simulated" />}
          pad={false}
        >
          {simResults.length === 0 ? (
            <EmptyState
              title="No simulation results"
              detail="Run the signal simulation to rank delay-reduction opportunities."
            />
          ) : (
            <>
              <div className="grid grid-cols-2 gap-4 border-b border-line-soft px-5 py-4">
                <Stat
                  label="Simulated avg delay"
                  value={`${fmtInt(overallAvgDelayAfter)}s`}
                  detail={
                    signedPct(overallAvgDelayBefore, overallAvgDelayAfter) === 0
                      ? `Unchanged from ${fmtInt(overallAvgDelayBefore)}s — approaches saturated (model estimate)`
                      : `${signedPct(overallAvgDelayBefore, overallAvgDelayAfter)}% vs ${fmtInt(overallAvgDelayBefore)}s current timing (model estimate)`
                  }
                />
                <Stat
                  label="Est. max queue"
                  value={`${fmtInt(overallMaxQueueAfter)}`}
                  unit="veh"
                  detail={
                    signedPct(overallMaxQueueBefore, overallMaxQueueAfter) === 0
                      ? `At storage cap in both timings (${fmtInt(overallMaxQueueBefore)} veh)`
                      : `${signedPct(overallMaxQueueBefore, overallMaxQueueAfter)}% vs ${fmtInt(overallMaxQueueBefore)} veh current timing`
                  }
                />
              </div>
              <ul className="divide-y divide-line-soft">
                {opportunities.map((s) => (
                  <li key={s.intersection_id} className="flex items-center gap-4 px-5 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium text-paper">{s.intersection_name}</p>
                      <p className="uf-num mt-0.5 text-xs text-steel">
                        {fmtInt(s.before_avg_delay_sec)}s → {fmtInt(s.after_avg_delay_sec)}s avg delay
                      </p>
                    </div>
                    <span
                      className="uf-num flex-none text-sm font-semibold"
                      style={{ color: s.delayGain > 0 ? SEV_HEX.low : SEV_HEX.neutral }}
                    >
                      {s.delayGain > 0 ? `−${fmtInt(s.delayGain)}s` : '0s'}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="border-t border-line-soft px-5 py-3">
                <button
                  type="button"
                  className="uf-btn uf-btn-ghost"
                  onClick={() => onNavigateToTab('signal')}
                >
                  Open signal optimisation
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
                </button>
              </div>
            </>
          )}
        </Panel>
      </div>
    </div>
  );
};
