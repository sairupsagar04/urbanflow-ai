import React, { useState } from 'react';
import { BottleneckItem } from '../types';
import { Filter, ShieldAlert } from 'lucide-react';
import {
  PageHeader,
  Panel,
  Stat,
  SeverityChip,
  EmptyState,
  severityFromCongestion,
  severityFromVc,
  fmtInt,
  fmtVc,
} from './ui';

interface BottlenecksViewProps {
  bottlenecks: BottleneckItem[];
  bottleneckCount: number;
}

export const BottlenecksView: React.FC<BottlenecksViewProps> = ({
  bottlenecks,
  bottleneckCount,
}) => {
  const [selectedIntersection, setSelectedIntersection] = useState<string>('ALL');

  const intersectionsList = Array.from(new Set(bottlenecks.map((b) => b.intersection_name)));

  const filteredBottlenecks = selectedIntersection === 'ALL'
    ? bottlenecks
    : bottlenecks.filter((b) => b.intersection_name === selectedIntersection);

  const activeFilteredCount = filteredBottlenecks.length;
  // App currently renders this view without bottleneckCount; fall back to the
  // list length so the register never reports an undefined total.
  const totalCount = bottleneckCount ?? bottlenecks.length;

  const severeCount = bottlenecks.filter((b) => b.congestion_level === 'Severe').length;
  const highCount = bottlenecks.filter((b) => b.congestion_level === 'High').length;
  const worstQueue =
    bottlenecks.length > 0
      ? bottlenecks.reduce((worst, b) =>
          b.queue_growth_rate > worst.queue_growth_rate ? b : worst,
        )
      : null;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Incident & risk management"
        title="Critical Bottleneck Identification"
        description="Ranked approach legs evaluated by volume-to-capacity (V/C) ratios, queue growth rate, and incident impact."
        provenance="estimated"
        provenanceLabel="V/C model estimate"
        actions={
          <>
            {/* Requirement 5: Display exact number of bottlenecks beside column/header */}
            <span className="uf-chip uf-sev-critical">
              <ShieldAlert className="h-3.5 w-3.5" aria-hidden />
              No. of Bottlenecks: {activeFilteredCount}
            </span>
            <div className="flex items-center gap-2">
              <Filter className="h-4 w-4 text-faint" aria-hidden />
              <label htmlFor="bottleneck-intersection-filter" className="sr-only">
                Filter bottlenecks by intersection
              </label>
              <select
                id="bottleneck-intersection-filter"
                value={selectedIntersection}
                onChange={(e) => setSelectedIntersection(e.target.value)}
                className="uf-select text-xs"
              >
                <option value="ALL">All Intersections ({bottlenecks.length} Total Bottlenecks)</option>
                {intersectionsList.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
          </>
        }
      />

      {/* Summary strip */}
      <Panel pad={false}>
        <div className="grid grid-cols-1 divide-y divide-line-soft sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4">
          <div className="px-5 py-4 lg:border-r lg:border-line-soft">
            <Stat
              label="Total bottlenecks detected"
              value={fmtInt(totalCount)}
              unit="locations"
              detail="Exceeding 0.78 Volume/Capacity threshold in Hyderabad"
              severity={totalCount > 0 ? 'critical' : 'low'}
            />
          </div>
          <div className="px-5 py-4 lg:border-r lg:border-line-soft">
            <Stat
              label="Severe bottlenecks"
              value={fmtInt(severeCount)}
              unit="approaches"
              detail="V/C ratio ≥ 0.95 (Immediate signal re-split required)"
              severity={severeCount > 0 ? 'critical' : 'low'}
            />
          </div>
          <div className="px-5 py-4 lg:border-r lg:border-line-soft">
            <Stat
              label="High bottlenecks"
              value={fmtInt(highCount)}
              unit="approaches"
              detail="Approaching saturation — monitor and plan re-split"
              severity={highCount > 0 ? 'high' : 'low'}
            />
          </div>
          <div className="px-5 py-4">
            <Stat
              label="Highest queue growth"
              value={worstQueue ? `+${worstQueue.queue_growth_rate}` : '—'}
              unit={worstQueue ? 'veh/min' : undefined}
              detail={
                worstQueue
                  ? `${worstQueue.intersection_name} · ${worstQueue.approach} approach peak buildup`
                  : 'No queue buildup in the current register'
              }
              severity={worstQueue ? 'moderate' : 'low'}
            />
          </div>
        </div>
      </Panel>

      {/* Risk register */}
      <Panel
        eyebrow="Risk register"
        title={`Ranked Bottlenecks (${activeFilteredCount} Listed)`}
        actions={
          <span className="uf-num text-[11px] text-faint">
            Sorted by V/C Ratio &amp; Queue Growth Rate
          </span>
        }
        pad={false}
      >
        {filteredBottlenecks.length === 0 ? (
          <EmptyState
            title={
              bottlenecks.length === 0
                ? 'Network within capacity'
                : 'No bottlenecks at this intersection'
            }
            detail={
              bottlenecks.length === 0
                ? 'No approach leg exceeds the 0.78 volume-to-capacity threshold in the loaded records. This reflects the loaded dataset only — it is not a live field reading.'
                : 'No approach at the selected intersection exceeds the bottleneck threshold in the loaded records.'
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="uf-table">
              <thead>
                <tr>
                  <th scope="col" className="num">Rank</th>
                  <th scope="col">Intersection</th>
                  <th scope="col">Approach &amp; Road</th>
                  <th scope="col" className="num">Peak Demand</th>
                  <th scope="col" className="num">Capacity</th>
                  <th scope="col">V/C Ratio</th>
                  <th scope="col" className="num">Queue Growth</th>
                  <th scope="col" className="num">Avg Delay</th>
                  <th scope="col">Congestion</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {filteredBottlenecks.map((b) => {
                  const vcSeverity = severityFromVc(b.vc_ratio);
                  return (
                    <tr key={`${b.intersection_id}-${b.approach}`}>
                      <td className="num whitespace-nowrap">
                        <span className="font-semibold text-paper">{b.rank}</span>{' '}
                        <span className="text-faint">/ {totalCount}</span>
                      </td>
                      <td className="font-medium">{b.intersection_name}</td>
                      <td>
                        {b.road_name}{' '}
                        <span className="uf-num text-[11px] text-faint">({b.approach})</span>
                      </td>
                      <td className="num whitespace-nowrap text-paper">
                        {fmtInt(b.vehicles_per_min)} veh/min
                      </td>
                      <td className="num whitespace-nowrap">{fmtInt(b.capacity_per_min)} veh/min</td>
                      <td className="min-w-32">
                        <div className="flex items-center gap-2.5">
                          <span
                            className="uf-num text-sm font-semibold"
                            style={{ color: `var(--color-sev-${vcSeverity})` }}
                          >
                            {fmtVc(b.vc_ratio)}
                          </span>
                          <div
                            className="h-1.5 w-16 overflow-hidden rounded-sm bg-graphite-700"
                            role="progressbar"
                            aria-label={`V/C ratio ${fmtVc(b.vc_ratio)} for ${b.intersection_name} ${b.approach} approach`}
                            aria-valuenow={b.vc_ratio}
                            aria-valuemin={0}
                            aria-valuemax={1}
                          >
                            <div
                              className="h-full"
                              style={{
                                width: `${Math.min(100, Math.max(0, b.vc_ratio * 100))}%`,
                                background: `var(--color-sev-${vcSeverity})`,
                              }}
                            />
                          </div>
                        </div>
                      </td>
                      <td className="num whitespace-nowrap text-sev-moderate">
                        +{b.queue_growth_rate} veh/min
                      </td>
                      <td className="num whitespace-nowrap">{fmtInt(b.avg_delay_sec)} sec</td>
                      <td>
                        <SeverityChip
                          severity={severityFromCongestion(b.congestion_level)}
                          label={b.congestion_level}
                        />
                      </td>
                      <td>
                        {b.incident !== 'None' ? (
                          <SeverityChip severity="moderate" label={b.incident} />
                        ) : (
                          <SeverityChip severity="neutral" label="No incident reported" dot={false} />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="border-t border-line-soft px-5 py-3 text-[11px] leading-relaxed text-faint">
          V/C, queue growth and delay are model estimates from the loaded records, not live field
          measurements. Field verification should precede any signal re-split.
        </p>
      </Panel>
    </div>
  );
};
