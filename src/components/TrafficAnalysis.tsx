import React from 'react';
import { PeakPeriodInfo, TrafficRecord } from '../types';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  BarChart,
  Bar,
  Cell,
} from 'recharts';
import { PageHeader, Panel, EmptyState, ProvenanceTag, SeverityChip, fmtInt } from './ui';

interface TrafficAnalysisProps {
  records: TrafficRecord[];
  peaks: PeakPeriodInfo[];
}

const CHART_TOOLTIP = {
  backgroundColor: '#19212c',
  border: '1px solid #232e3d',
  borderRadius: '6px',
  color: '#e8ebef',
  fontSize: '12px',
  fontFamily: '"IBM Plex Mono", monospace',
} as const;

const AXIS_TICK = { fontSize: 10.5, fill: '#6e7b8c', fontFamily: '"IBM Plex Mono", monospace' } as const;

export const TrafficAnalysis: React.FC<TrafficAnalysisProps> = ({
  records,
  peaks,
}) => {
  // Aggregate volume by 30-min time slot across all approaches
  const timeMap: Record<string, { time: string; avgVpm: number; totalVpm: number; count: number }> = {};
  records.forEach((r) => {
    if (!timeMap[r.timestamp]) {
      timeMap[r.timestamp] = { time: r.timestamp, avgVpm: 0, totalVpm: 0, count: 0 };
    }
    timeMap[r.timestamp].totalVpm += r.vehicles_per_minute;
    timeMap[r.timestamp].count += 1;
  });

  const timeSeries = Object.values(timeMap)
    .sort((a, b) => a.time.localeCompare(b.time))
    .map((item) => ({
      time: item.time,
      avgVpm: Math.round(item.totalVpm / (item.count || 1)),
      totalVpm: item.totalVpm,
    }));

  // Group demand by Congestion Level
  const levelCounts = { Low: 0, Moderate: 0, High: 0, Severe: 0 };
  records.forEach((r) => {
    const capacity = Math.max(1, (r.lanes || 2) * 28);
    const vc = r.vehicles_per_minute / capacity;
    if (vc < 0.6) levelCounts.Low += 1;
    else if (vc < 0.82) levelCounts.Moderate += 1;
    else if (vc < 0.95) levelCounts.High += 1;
    else levelCounts.Severe += 1;
  });

  const levelData = [
    { name: 'Low (<0.60 V/C)', short: 'Low', range: '< 0.60', count: levelCounts.Low, color: '#3d9d74', severity: 'low' as const, meaning: 'Unimpeded flow' },
    { name: 'Moderate (0.60-0.81 V/C)', short: 'Moderate', range: '0.60–0.81', count: levelCounts.Moderate, color: '#d9a441', severity: 'moderate' as const, meaning: 'Stable flow' },
    { name: 'High (0.82-0.94 V/C)', short: 'High', range: '0.82–0.94', count: levelCounts.High, color: '#e07b39', severity: 'high' as const, meaning: 'Approaching saturation' },
    { name: 'Severe (≥0.95 V/C)', short: 'Severe', range: '≥ 0.95', count: levelCounts.Severe, color: '#e5484d', severity: 'critical' as const, meaning: 'Oversaturated queue buildup' },
  ];

  // Highest-demand approaches, aggregated from the same records (display only).
  const approachMap: Record<
    string,
    { junction: string; approach: string; road: string; totalVpm: number; maxVpm: number; count: number }
  > = {};
  records.forEach((r) => {
    const key = `${r.intersection_id}-${r.approach}`;
    if (!approachMap[key]) {
      approachMap[key] = {
        junction: r.intersection_name || r.intersection_id,
        approach: r.approach,
        road: r.road_name || '—',
        totalVpm: 0,
        maxVpm: 0,
        count: 0,
      };
    }
    approachMap[key].totalVpm += r.vehicles_per_minute;
    approachMap[key].count += 1;
    if (r.vehicles_per_minute > approachMap[key].maxVpm) {
      approachMap[key].maxVpm = r.vehicles_per_minute;
    }
  });
  const topApproaches = Object.values(approachMap)
    .map((a) => ({ ...a, avgVpm: Math.round(a.totalVpm / (a.count || 1)) }))
    .sort((a, b) => b.avgVpm - a.avgVpm)
    .slice(0, 8);
  const maxApproachAvg = topApproaches.length > 0 ? topApproaches[0].avgVpm : 0;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Traffic analysis"
        title="Time-of-Day Traffic & Peak Analysis"
        description="Historical flow aggregation identifying morning commute peaks, evening exit surges, and capacity utilization."
        provenance="estimated"
        provenanceLabel="Historical aggregation"
      />

      {records.length === 0 ? (
        <Panel>
          <EmptyState
            title="No traffic records loaded"
            detail="Load the benchmark dataset or upload counts in Data Management, then return here for peak and congestion analysis."
          />
        </Panel>
      ) : (
        <>
          {/* Q1 — When are the peaks? */}
          <Panel
            eyebrow="Question 01 · When are the peaks?"
            title="Peak-period readout"
            actions={<ProvenanceTag kind="estimated" label="Derived from loaded records" />}
            pad={false}
          >
            {peaks.length === 0 ? (
              <EmptyState
                title="No peak periods computed"
                detail="Peak windows appear once the loaded records cover a full day of observations."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="uf-table">
                  <thead>
                    <tr>
                      <th scope="col">Period</th>
                      <th scope="col">Window</th>
                      <th scope="col" className="num">Avg demand</th>
                      <th scope="col" className="num">Max demand</th>
                      <th scope="col">Peak intensity</th>
                      <th scope="col">Busiest approach</th>
                      <th scope="col">Busiest intersection</th>
                    </tr>
                  </thead>
                  <tbody>
                    {peaks.map((peak) => (
                      <tr key={peak.periodName}>
                        <td className="font-medium">{peak.periodName}</td>
                        <td className="uf-num whitespace-nowrap">{peak.timeRange}</td>
                        <td className="num">
                          {fmtInt(peak.avgVehiclesPerMin)} <span className="text-faint">veh/min</span>
                        </td>
                        <td className="num text-signal">
                          {fmtInt(peak.maxVehiclesPerMin)} <span className="text-faint">veh/min</span>
                        </td>
                        <td className="min-w-36">
                          <div className="flex items-center gap-2.5">
                            <div
                              className="h-1.5 flex-1 overflow-hidden rounded-sm bg-graphite-700"
                              role="progressbar"
                              aria-label={`${peak.periodName} peak intensity`}
                              aria-valuenow={peak.peakIntensityPct}
                              aria-valuemin={0}
                              aria-valuemax={100}
                            >
                              <div
                                className="h-full bg-signal"
                                style={{ width: `${Math.min(100, Math.max(0, peak.peakIntensityPct))}%` }}
                              />
                            </div>
                            <span className="uf-num text-xs text-paper">{peak.peakIntensityPct}%</span>
                          </div>
                        </td>
                        <td>{peak.busiestApproach}</td>
                        <td>{peak.busiestIntersection}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="border-t border-line-soft px-5 py-4">
              <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <h4 className="text-[13px] font-semibold text-paper">
                    Diurnal Traffic Flow Profile (Vehicles/Min vs Time)
                  </h4>
                  <p className="text-xs text-steel">
                    Identifying recurring peak windows across Hyderabad arterial corridors
                  </p>
                </div>
                <span className="uf-num text-[11px] text-faint">
                  {fmtInt(records.length)} observation windows · mean across approaches
                </span>
              </div>
              <div className="h-64 w-full" role="img" aria-label="Line chart of average vehicles per minute by time of day">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={timeSeries} margin={{ top: 10, right: 10, left: -12, bottom: 0 }}>
                    <CartesianGrid stroke="rgba(255,255,255,0.045)" vertical={false} />
                    <XAxis dataKey="time" tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: '#232e3d' }} />
                    <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} />
                    <Tooltip
                      contentStyle={CHART_TOOLTIP}
                      labelStyle={{ color: '#e9a13b', fontWeight: 600 }}
                      cursor={{ stroke: '#232e3d' }}
                    />
                    <Line
                      type="monotone"
                      dataKey="avgVpm"
                      stroke="#e9a13b"
                      strokeWidth={2}
                      dot={{ r: 2.5, fill: '#e9a13b', strokeWidth: 0 }}
                      activeDot={{ r: 4 }}
                      name="Avg Veh/Min"
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          </Panel>

          {/* Q2 — Where is congestion concentrated? */}
          <Panel
            eyebrow="Question 02 · Where is congestion concentrated?"
            title="Observation windows by congestion level"
            actions={<ProvenanceTag kind="estimated" label="V/C model estimate" />}
          >
            <p className="-mt-1 mb-4 text-xs text-steel">
              Total observation instances across all 6 Hyderabad intersections, classified by
              volume-to-capacity ratio.
            </p>
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
              <div
                className="h-56 w-full lg:col-span-3"
                role="img"
                aria-label="Bar chart of observation windows by congestion level"
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={levelData} margin={{ top: 10, right: 10, left: -12, bottom: 0 }}>
                    <CartesianGrid stroke="rgba(255,255,255,0.045)" vertical={false} />
                    <XAxis dataKey="name" tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: '#232e3d' }} interval={0} />
                    <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} />
                    <Tooltip contentStyle={CHART_TOOLTIP} cursor={{ fill: 'rgba(255,255,255,0.03)' }} />
                    <Bar dataKey="count" name="Instances" radius={[2, 2, 0, 0]} maxBarSize={72}>
                      {levelData.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>

              <div className="lg:col-span-2">
                <table className="uf-table">
                  <thead>
                    <tr>
                      <th scope="col">Level</th>
                      <th scope="col" className="num">Windows</th>
                      <th scope="col" className="num">Share</th>
                    </tr>
                  </thead>
                  <tbody>
                    {levelData.map((level) => (
                      <tr key={level.name}>
                        <td>
                          <SeverityChip severity={level.severity} label={`${level.short} ${level.range}`} />
                          <div className="mt-1 text-[11px] text-faint">{level.meaning}</div>
                        </td>
                        <td className="num">{fmtInt(level.count)}</td>
                        <td className="num">
                          {records.length > 0
                            ? `${Math.round((level.count / records.length) * 100)}%`
                            : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="uf-inset mt-5 px-4 py-3.5">
              <div className="uf-eyebrow mb-2">Congestion score &amp; capacity formula</div>
              <p className="text-xs leading-relaxed text-steel">
                The congestion level is derived transparently by comparing historical traffic
                demand <code className="uf-num text-paper">V</code> against estimated saturation
                flow capacity <code className="uf-num text-paper">C</code>:
              </p>
              <p className="uf-num mt-2.5 text-[13px] text-signal">
                V/C Ratio = Vehicles_Per_Min / (Lanes × 28 veh/min/lane)
              </p>
              <p className="mt-1.5 text-[11px] text-faint">
                Where 28 veh/min/lane represents saturation flow rate under signalized conditions.
              </p>
            </div>
          </Panel>

          {/* Q3 — Which approaches carry the highest demand? */}
          <Panel
            eyebrow="Question 03 · Which approaches carry the highest demand?"
            title="Highest-demand approaches"
            actions={<ProvenanceTag kind="estimated" label="Mean of loaded records" />}
            pad={false}
          >
            <div className="overflow-x-auto">
              <table className="uf-table">
                <thead>
                  <tr>
                    <th scope="col" className="num">Rank</th>
                    <th scope="col">Intersection</th>
                    <th scope="col">Approach</th>
                    <th scope="col">Road</th>
                    <th scope="col">Mean demand</th>
                    <th scope="col" className="num">Peak window</th>
                    <th scope="col" className="num">Windows</th>
                  </tr>
                </thead>
                <tbody>
                  {topApproaches.map((a, idx) => (
                    <tr key={`${a.junction}-${a.approach}`}>
                      <td className="num text-faint">{idx + 1}</td>
                      <td className="font-medium">{a.junction}</td>
                      <td>{a.approach}</td>
                      <td>{a.road}</td>
                      <td className="min-w-44">
                        <div className="flex items-center gap-2.5">
                          <div className="h-1.5 flex-1 overflow-hidden rounded-sm bg-graphite-700" aria-hidden>
                            <div
                              className="h-full bg-steel-blue"
                              style={{
                                width: `${maxApproachAvg > 0 ? Math.round((a.avgVpm / maxApproachAvg) * 100) : 0}%`,
                              }}
                            />
                          </div>
                          <span className="uf-num whitespace-nowrap text-xs text-paper">
                            {fmtInt(a.avgVpm)} veh/min
                          </span>
                        </div>
                      </td>
                      <td className="num">{fmtInt(a.maxVpm)} veh/min</td>
                      <td className="num">{fmtInt(a.count)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="border-t border-line-soft px-5 py-3 text-[11px] leading-relaxed text-faint">
              Ranked by mean vehicles/minute across every loaded observation window for that
              approach. Demand alone is not congestion — read it against the V/C classification
              above, which accounts for lane capacity.
            </p>
          </Panel>
        </>
      )}
    </div>
  );
};
