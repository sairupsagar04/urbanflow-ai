import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Ban,
  Bell,
  Check,
  ChevronDown,
  ClipboardCheck,
  Clock3,
  FilePlus2,
  History,
  Lock,
  Play,
  Radio,
  ScrollText,
  Search,
  Send,
  Settings2,
  ShieldAlert,
  Siren,
  SlidersHorizontal,
  Square,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { apiJson, type SessionUser } from '../api/auth';
import type { TelemetryTick } from '../api/liveFeed';
import type { SignalRecommendation, TrafficRecord } from '../types';
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  Panel,
  ProvenanceTag,
  SeverityChip,
  Stat,
  Tooltip,
  severityFromCongestion,
  severityFromVc,
  useToast,
  type Severity,
} from './ui';

/**
 * Phase 3 operations views: live feed, incidents, approvals, audit, admin.
 * Restyled onto the shared UrbanFlow design system (ui.tsx + .uf-* tokens).
 * Props, API calls, state transitions and RBAC gating are unchanged from the
 * original implementation — buttons the role cannot use are hidden/disabled
 * here AND enforced server-side (403). No data is invented: every value
 * shown is derived from props or from the API payloads already fetched.
 */

function useLoad<T>(path: string, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const reload = useCallback(() => {
    setLoading(true);
    apiJson<T>(path)
      .then((d) => {
        setData(d);
        setError('');
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);
  useEffect(reload, [reload]);
  return { data, error, loading, reload };
}

/* ---------------- shared formatting / chips ---------------- */

const pretty = (s: string) =>
  s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

function fmtDT(v: unknown): string {
  if (!v) return '—';
  const d = new Date(v as string);
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

/** "3h 12m", "2d 4h", "18m" — magnitude only; callers add ago/remaining. */
function fmtDuration(ms: number): string {
  const mins = Math.max(0, Math.round(Math.abs(ms) / 60_000));
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return `${hours}h ${mins % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

function ageLabel(v: unknown, now: number): string {
  if (!v) return '—';
  const t = new Date(v as string).getTime();
  if (Number.isNaN(t)) return '—';
  return `${fmtDuration(now - t)} ago`;
}

const STATUS_SEVERITY: Record<string, Severity> = {
  // incident lifecycle
  new: 'high',
  acknowledged: 'moderate',
  in_progress: 'info',
  resolved: 'low',
  closed: 'neutral',
  // recommendation pipeline
  draft: 'neutral',
  pending_approval: 'moderate',
  approved: 'low',
  rejected: 'critical',
  applied: 'info',
};

const StatusChip: React.FC<{ status: string }> = ({ status }) => (
  <SeverityChip severity={STATUS_SEVERITY[status] ?? 'neutral'} label={pretty(status)} />
);

function incidentSeverity(sev: string): Severity {
  switch ((sev ?? '').toLowerCase()) {
    case 'critical':
      return 'critical';
    case 'high':
      return 'high';
    case 'medium':
    case 'moderate':
      return 'moderate';
    case 'low':
      return 'low';
    default:
      return 'neutral';
  }
}

/** V/C bar scaled to 1.20 with a marker at capacity (1.00). */
const VcBar: React.FC<{ vc: number }> = ({ vc }) => {
  const sev = severityFromVc(vc);
  return (
    <span className="flex items-center gap-2.5">
      <span
        className="relative h-1.5 w-24 flex-none overflow-hidden rounded-sm bg-graphite-700"
        role="img"
        aria-label={`Volume to capacity ratio ${vc.toFixed(2)}`}
      >
        <span
          className="absolute inset-y-0 left-0"
          style={{
            width: `${Math.min(100, (vc / 1.2) * 100)}%`,
            background: `var(--color-sev-${sev})`,
          }}
        />
        <span
          className="absolute inset-y-0 w-px bg-paper/60"
          style={{ left: `${(1 / 1.2) * 100}%` }}
          aria-hidden
        />
      </span>
      <span className="uf-num text-[13px] text-paper">{vc.toFixed(2)}</span>
    </span>
  );
};

/** Divided summary strip — one panel, hairline-separated stats. */
const SummaryStrip: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="uf-panel mb-4 grid grid-cols-2 divide-line-soft max-lg:gap-y-0 lg:grid-cols-4 lg:divide-x">
    {children}
  </div>
);
const SummaryCell: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="px-5 py-4">{children}</div>
);

const ExpandButton: React.FC<{ open: boolean; label: string; onClick: () => void }> = ({
  open,
  label,
  onClick,
}) => (
  <button
    type="button"
    className="uf-btn uf-btn-ghost px-2 py-1 text-xs"
    aria-expanded={open}
    aria-label={`${open ? 'Hide' : 'Show'} ${label}`}
    onClick={onClick}
  >
    {open ? 'Hide' : 'Details'}
    <ChevronDown
      className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`}
      aria-hidden
    />
  </button>
);

/* ============================================================
   Incidents
   ============================================================ */

const NEXT: Record<string, string[]> = {
  new: ['acknowledged'],
  acknowledged: ['in_progress', 'resolved'],
  in_progress: ['resolved'],
  resolved: ['closed', 'in_progress'],
  closed: [],
};

const LIFECYCLE = ['new', 'acknowledged', 'in_progress', 'resolved', 'closed'];

export const IncidentsView: React.FC<{ user: SessionUser; records: TrafficRecord[] }> = ({
  user,
  records,
}) => {
  const { data, error, loading, reload } = useLoad<{ incidents: any[] }>('/api/v1/incidents');
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const [expanded, setExpanded] = useState<number | null>(null);
  const [confirmClose, setConfirmClose] = useState<any | null>(null);

  const act = async (key: string, fn: () => Promise<unknown>, msg: string) => {
    setBusy(key);
    try {
      await fn();
      toast('success', msg);
      reload();
    } catch (e) {
      toast('error', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy('');
    }
  };

  const transition = (i: any, to: string) =>
    act(
      `transition-${i.id}-${to}`,
      () =>
        apiJson(`/api/v1/incidents/${i.id}/transition`, {
          method: 'POST',
          body: JSON.stringify({ to }),
        }),
      `Incident ${i.id} -> ${to}`,
    );

  const incidents = data?.incidents ?? [];
  const now = Date.now();
  const isOpen = (i: any) => ['new', 'acknowledged', 'in_progress'].includes(i.status);
  const open = incidents.filter(isOpen);
  const breached = open.filter(
    (i) => i.escalatedAt || (i.slaDueAt && new Date(i.slaDueAt).getTime() < now),
  );
  const criticalHigh = open.filter((i) => ['critical', 'high'].includes(i.severity));
  const byStatus = LIFECYCLE.map((s) => ({
    status: s,
    count: incidents.filter((i) => i.status === s).length,
  }));

  return (
    <div>
      <PageHeader
        eyebrow="Operations · Incident management"
        title="Incidents"
        description={`Severe congestion and V/C-threshold breaches auto-create incidents with an SLA clock. Lifecycle: New → Acknowledged → In Progress → Resolved → Closed. Signed in as ${user.email} (${user.role}).`}
        actions={
          <button
            type="button"
            className="uf-btn uf-btn-primary"
            disabled={busy === 'evaluate'}
            onClick={() =>
              act(
                'evaluate',
                () =>
                  apiJson('/api/v1/incidents/evaluate', {
                    method: 'POST',
                    body: JSON.stringify({ records }),
                  }),
                'Evaluation complete (severe / V/C-threshold approaches auto-create incidents).',
              )
            }
          >
            <Siren className="h-4 w-4" aria-hidden />
            {busy === 'evaluate' ? 'Evaluating…' : `Evaluate current data (${records.length} records)`}
          </button>
        }
      />

      <SummaryStrip>
        <SummaryCell>
          <Stat label="Open incidents" value={open.length} detail="New, acknowledged or in progress" />
        </SummaryCell>
        <SummaryCell>
          <Stat
            label="Critical / high (open)"
            value={criticalHigh.length}
            severity={criticalHigh.length ? 'high' : undefined}
            detail="Highest-severity open workload"
          />
        </SummaryCell>
        <SummaryCell>
          <Stat
            label="SLA breached / escalated"
            value={breached.length}
            severity={breached.length ? 'critical' : undefined}
            detail="Open past SLA due time, or escalated"
          />
        </SummaryCell>
        <SummaryCell>
          <Stat
            label="Resolved / closed"
            value={incidents.length - open.length}
            detail={`${incidents.length} incident(s) on record`}
          />
        </SummaryCell>
      </SummaryStrip>

      <Panel
        eyebrow="Register"
        title="All incidents"
        pad={false}
        actions={
          <div className="flex flex-wrap items-center gap-1.5" aria-label="Incidents by status">
            {byStatus.map(({ status, count }) => (
              <span key={status} className="flex items-center gap-1.5">
                <StatusChip status={status} />
                <span className="uf-num text-xs text-steel">{count}</span>
              </span>
            ))}
          </div>
        }
      >
        {error ? (
          <div className="px-5 py-4">
            <ErrorState title="Could not load incidents" detail={error} />
          </div>
        ) : loading && !data ? (
          <LoadingState label="Loading incidents" />
        ) : incidents.length === 0 ? (
          <EmptyState
            title="No incidents on record"
            detail="Evaluate the current data to auto-create incidents from severe congestion or V/C-threshold breaches."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="uf-table">
              <thead>
                <tr>
                  <th scope="col">Incident</th>
                  <th scope="col">Severity</th>
                  <th scope="col">Status</th>
                  <th scope="col">V/C evidence</th>
                  <th scope="col">SLA</th>
                  <th scope="col">Assignee</th>
                  <th scope="col">Age</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {incidents.map((i) => {
                  const vc = i.evidence?.vcRatio;
                  const due = i.slaDueAt ? new Date(i.slaDueAt).getTime() : NaN;
                  const overdue = isOpen(i) && !Number.isNaN(due) && due < now;
                  const isExpanded = expanded === i.id;
                  return (
                    <React.Fragment key={i.id}>
                      <tr>
                        <td className="min-w-56">
                          <span className="uf-num mr-2 text-xs text-faint">#{i.id}</span>
                          <span className="font-medium text-paper">{i.title}</span>
                          {(i.intersectionId || i.approach) && (
                            <span className="mt-0.5 block text-xs text-faint">
                              {[i.intersectionId, i.approach && `${i.approach} approach`]
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                          )}
                          {i.escalatedAt && (
                            <span className="mt-1.5 block">
                              <SeverityChip severity="critical" label="Escalated" />
                            </span>
                          )}
                        </td>
                        <td>
                          <SeverityChip
                            severity={incidentSeverity(i.severity)}
                            label={pretty(String(i.severity ?? '—'))}
                          />
                        </td>
                        <td>
                          <StatusChip status={i.status} />
                        </td>
                        <td>
                          {typeof vc === 'number' ? (
                            <VcBar vc={vc} />
                          ) : (
                            <span className="uf-num text-faint">—</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap">
                          <span className="uf-num text-xs">{fmtDT(i.slaDueAt)}</span>
                          {isOpen(i) && !Number.isNaN(due) && (
                            <span
                              className={`mt-0.5 flex items-center gap-1 text-[11px] ${
                                overdue ? 'font-semibold text-sev-critical' : 'text-faint'
                              }`}
                            >
                              <Clock3 className="h-3 w-3" aria-hidden />
                              {overdue
                                ? `Breached ${fmtDuration(now - due)} ago`
                                : `${fmtDuration(due - now)} remaining`}
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap text-[13px]">
                          {i.assignedToUserId ? (
                            <span className="uf-num">User #{i.assignedToUserId}</span>
                          ) : (
                            <span className="text-faint">Unassigned</span>
                          )}
                        </td>
                        <td className="uf-num whitespace-nowrap text-xs">{ageLabel(i.createdAt, now)}</td>
                        <td>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {(NEXT[i.status] ?? []).map((to) => (
                              <button
                                key={to}
                                type="button"
                                className="uf-btn px-2.5 py-1 text-xs"
                                disabled={busy === `transition-${i.id}-${to}`}
                                onClick={() =>
                                  to === 'closed' ? setConfirmClose(i) : transition(i, to)
                                }
                              >
                                {pretty(to)}
                              </button>
                            ))}
                            <ExpandButton
                              open={isExpanded}
                              label={`details for incident ${i.id}`}
                              onClick={() => setExpanded(isExpanded ? null : i.id)}
                            />
                          </div>
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr>
                          <td colSpan={8} className="bg-graphite-850 px-5 py-4">
                            <div
                              className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-2"
                              aria-label={`Lifecycle progress: currently ${pretty(i.status)}`}
                            >
                              {LIFECYCLE.map((s, idx) => {
                                const current = LIFECYCLE.indexOf(i.status);
                                const done = idx < current;
                                const active = idx === current;
                                return (
                                  <span key={s} className="flex items-center gap-2">
                                    <span
                                      className={`flex items-center gap-1.5 text-xs ${
                                        active
                                          ? 'font-semibold text-paper'
                                          : done
                                            ? 'text-sev-low'
                                            : 'text-faint'
                                      }`}
                                    >
                                      <span
                                        className={`flex h-4 w-4 items-center justify-center rounded-full border ${
                                          active
                                            ? 'border-signal text-signal'
                                            : done
                                              ? 'border-sev-low'
                                              : 'border-line'
                                        }`}
                                        aria-hidden
                                      >
                                        {done && <Check className="h-2.5 w-2.5" />}
                                      </span>
                                      {pretty(s)}
                                    </span>
                                    {idx < LIFECYCLE.length - 1 && (
                                      <ArrowRight className="h-3 w-3 text-faint" aria-hidden />
                                    )}
                                  </span>
                                );
                              })}
                            </div>
                            <dl className="grid gap-x-8 gap-y-2 text-[13px] sm:grid-cols-2 lg:grid-cols-4">
                              {[
                                ['Junction', i.intersectionId ?? '—'],
                                ['Approach', i.approach ?? '—'],
                                ['Created', fmtDT(i.createdAt)],
                                ['Last updated', fmtDT(i.updatedAt)],
                                ['SLA due', fmtDT(i.slaDueAt)],
                                ['Escalated', fmtDT(i.escalatedAt)],
                                ['Resolved', fmtDT(i.resolvedAt)],
                                [
                                  'Assignee',
                                  i.assignedToUserId ? `User #${i.assignedToUserId}` : 'Unassigned',
                                ],
                              ].map(([k, v]) => (
                                <div key={k}>
                                  <dt className="uf-eyebrow">{k}</dt>
                                  <dd className="uf-num mt-0.5 text-paper">{v}</dd>
                                </div>
                              ))}
                            </dl>
                            {i.evidence && typeof i.evidence === 'object' && (
                              <div className="uf-inset mt-4 px-4 py-3">
                                <div className="uf-eyebrow mb-2">Trigger evidence snapshot</div>
                                <dl className="flex flex-wrap gap-x-8 gap-y-1.5 text-xs">
                                  {Object.entries(i.evidence).map(([k, v]) => (
                                    <span key={k} className="flex gap-2">
                                      <dt className="text-faint">{pretty(k)}</dt>
                                      <dd className="uf-num text-paper">
                                        {typeof v === 'number' ? v.toFixed(2) : String(v)}
                                      </dd>
                                    </span>
                                  ))}
                                </dl>
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <ConfirmDialog
        open={confirmClose !== null}
        title={`Close incident #${confirmClose?.id ?? ''}?`}
        detail="Closing is the final lifecycle state — a closed incident cannot be transitioned further. The closure is recorded in the audit log."
        confirmLabel="Close incident"
        danger
        busy={busy.startsWith('transition-')}
        onCancel={() => setConfirmClose(null)}
        onConfirm={() => {
          const i = confirmClose;
          setConfirmClose(null);
          if (i) transition(i, 'closed');
        }}
      />
    </div>
  );
};

/* ============================================================
   Approvals
   ============================================================ */

const PIPELINE = ['draft', 'pending_approval', 'approved', 'applied', 'rejected'];
const DIRECTIONS = [
  ['north_green', 'North'],
  ['south_green', 'South'],
  ['east_green', 'East'],
  ['west_green', 'West'],
] as const;

export const ApprovalsView: React.FC<{
  user: SessionUser;
  recommendations: SignalRecommendation[];
  synthetic: boolean;
}> = ({ user, recommendations, synthetic }) => {
  const { data, error, loading, reload } = useLoad<{ recommendations: any[] }>(
    '/api/v1/recommendations',
  );
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const [expanded, setExpanded] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<{ rec: any; action: 'reject' | 'apply' } | null>(null);
  const engineerUp = user.role === 'engineer' || user.role === 'admin';

  const act = async (key: string, fn: () => Promise<unknown>, msg: string) => {
    setBusy(key);
    try {
      await fn();
      toast('success', msg);
      reload();
    } catch (e) {
      toast('error', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy('');
    }
  };

  const createDrafts = () =>
    act(
      'create-drafts',
      async () => {
        for (const rec of recommendations) {
          await apiJson('/api/v1/recommendations', {
            method: 'POST',
            body: JSON.stringify({
              intersectionId: rec.intersection_id,
              currentTiming: rec.current_timing,
              recommendedTiming: rec.recommended_timing,
              rationale: `Webster reallocation; critical movement ${rec.critical_movement}`,
              confidence: rec.confidence,
              syntheticInput: synthetic,
            }),
          });
        }
      },
      `${recommendations.length} draft(s) created from current Webster recommendations.`,
    );

  const decide = (r: any, action: 'submit' | 'approve' | 'reject' | 'apply') =>
    act(
      `${action}-${r.id}`,
      () => apiJson(`/api/v1/recommendations/${r.id}/${action}`, { method: 'POST', body: '{}' }),
      {
        submit: 'Submitted for approval.',
        approve: 'Approved.',
        reject: 'Rejected.',
        apply: 'Applied — timing plan written, audit entry recorded.',
      }[action],
    );

  const recs = data?.recommendations ?? [];

  return (
    <div>
      <PageHeader
        eyebrow="Governance · Signal changes"
        title="Signal-change approvals"
        description="Draft → Pending Approval → Approved / Rejected → Applied. No self-approval; applying a timing plan requires a prior approval by another engineer, and every step is audited."
        provenance={synthetic ? 'synthetic' : undefined}
        provenanceLabel={synthetic ? 'Synthetic input data' : undefined}
        actions={
          engineerUp ? (
            <button
              type="button"
              className="uf-btn uf-btn-primary"
              disabled={busy === 'create-drafts'}
              onClick={createDrafts}
            >
              <FilePlus2 className="h-4 w-4" aria-hidden />
              {busy === 'create-drafts'
                ? 'Creating drafts…'
                : `Create drafts from Webster (${recommendations.length})`}
            </button>
          ) : undefined
        }
      />

      {!engineerUp && (
        <div
          className="mb-4 flex items-start gap-3 rounded-md border border-line bg-graphite-800 px-4 py-3 text-[13px] text-steel"
          role="note"
        >
          <Lock className="mt-0.5 h-4 w-4 flex-none text-faint" aria-hidden />
          <span>
            Operator role is read-only here. Engineers create, approve and apply timing changes;
            you can review the pipeline and the before/after splits below.
          </span>
        </div>
      )}

      {/* Pipeline stages */}
      <div className="uf-panel mb-4 grid grid-cols-2 divide-line-soft sm:grid-cols-3 lg:grid-cols-5 lg:divide-x">
        {PIPELINE.map((stage, idx) => (
          <div key={stage} className="px-5 py-4">
            <div className="flex items-center justify-between gap-2">
              <span className="uf-eyebrow">
                {idx + 1}. {pretty(stage)}
              </span>
              {idx < PIPELINE.length - 1 && (
                <ArrowRight className="h-3.5 w-3.5 text-faint max-lg:hidden" aria-hidden />
              )}
            </div>
            <div className="uf-kpi mt-1.5">{recs.filter((r) => r.status === stage).length}</div>
          </div>
        ))}
      </div>

      <Panel eyebrow="Register" title="Recommendations" pad={false}>
        {error ? (
          <div className="px-5 py-4">
            <ErrorState title="Could not load recommendations" detail={error} />
          </div>
        ) : loading && !data ? (
          <LoadingState label="Loading recommendations" />
        ) : recs.length === 0 ? (
          <EmptyState
            title="No recommendations yet"
            detail={
              engineerUp
                ? 'Create drafts from the current Webster recommendations to start the approval pipeline.'
                : 'An engineer has not created any signal-change drafts yet.'
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="uf-table">
              <thead>
                <tr>
                  <th scope="col">Junction</th>
                  <th scope="col">Status</th>
                  <th scope="col">Green split N/S/E/W — current → recommended</th>
                  <th scope="col">Input</th>
                  <th scope="col">Confidence</th>
                  <th scope="col">Created</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {recs.map((r) => {
                  const own = r.createdByUserId === user.id;
                  const isExpanded = expanded === r.id;
                  const split = (t: any) =>
                    DIRECTIONS.map(([k]) => t?.[k] ?? '—').join('/');
                  return (
                    <React.Fragment key={r.id}>
                      <tr>
                        <td className="whitespace-nowrap">
                          <span className="uf-num mr-2 text-xs text-faint">#{r.id}</span>
                          <span className="uf-num font-medium text-paper">{r.intersectionId}</span>
                        </td>
                        <td>
                          <StatusChip status={r.status} />
                        </td>
                        <td className="uf-num whitespace-nowrap text-xs">
                          <span className="text-faint">{split(r.currentTiming)}s</span>
                          <ArrowRight className="mx-1.5 inline h-3 w-3 text-faint" aria-hidden />
                          <span className="text-paper">{split(r.recommendedTiming)}s</span>
                        </td>
                        <td>
                          {r.syntheticInput ? (
                            <ProvenanceTag kind="synthetic" />
                          ) : (
                            <SeverityChip severity="neutral" label="Uploaded" dot={false} />
                          )}
                        </td>
                        <td className="text-[13px]">{r.confidence ?? '—'}</td>
                        <td className="whitespace-nowrap">
                          <span className="uf-num text-xs">{fmtDT(r.createdAt)}</span>
                          {r.createdByUserId != null && (
                            <span className="block text-[11px] text-faint">
                              by User #{r.createdByUserId}
                              {own ? ' (you)' : ''}
                            </span>
                          )}
                        </td>
                        <td>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {engineerUp && r.status === 'draft' && (
                              <button
                                type="button"
                                className="uf-btn px-2.5 py-1 text-xs"
                                disabled={busy === `submit-${r.id}`}
                                onClick={() => decide(r, 'submit')}
                              >
                                <Send className="h-3 w-3" aria-hidden /> Submit
                              </button>
                            )}
                            {engineerUp && r.status === 'pending_approval' && (
                              <>
                                <Tooltip
                                  label={
                                    own
                                      ? 'Cannot approve your own draft — another engineer must decide'
                                      : 'Approve this timing change'
                                  }
                                >
                                  <button
                                    type="button"
                                    className="uf-btn px-2.5 py-1 text-xs"
                                    disabled={own || busy === `approve-${r.id}`}
                                    title={own ? 'Cannot approve your own draft' : ''}
                                    onClick={() => decide(r, 'approve')}
                                  >
                                    <Check className="h-3 w-3" aria-hidden /> Approve
                                  </button>
                                </Tooltip>
                                <Tooltip
                                  label={
                                    own
                                      ? 'Cannot reject your own draft — another engineer must decide'
                                      : 'Reject this timing change'
                                  }
                                >
                                  <button
                                    type="button"
                                    className="uf-btn uf-btn-danger px-2.5 py-1 text-xs"
                                    disabled={own || busy === `reject-${r.id}`}
                                    title={own ? 'Cannot reject your own draft' : ''}
                                    onClick={() => setConfirm({ rec: r, action: 'reject' })}
                                  >
                                    <Ban className="h-3 w-3" aria-hidden /> Reject
                                  </button>
                                </Tooltip>
                                {own && (
                                  <span className="text-[11px] text-faint">
                                    Your draft — awaiting another engineer
                                  </span>
                                )}
                              </>
                            )}
                            {engineerUp && r.status === 'approved' && (
                              <button
                                type="button"
                                className="uf-btn uf-btn-primary px-2.5 py-1 text-xs"
                                disabled={busy === `apply-${r.id}`}
                                onClick={() => setConfirm({ rec: r, action: 'apply' })}
                              >
                                <ClipboardCheck className="h-3 w-3" aria-hidden /> Apply
                              </button>
                            )}
                            <ExpandButton
                              open={isExpanded}
                              label={`details for recommendation ${r.id}`}
                              onClick={() => setExpanded(isExpanded ? null : r.id)}
                            />
                          </div>
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr>
                          <td colSpan={7} className="bg-graphite-850 px-5 py-4">
                            <div className="grid gap-6 lg:grid-cols-[minmax(0,520px)_1fr]">
                              <div>
                                <div className="uf-eyebrow mb-2">
                                  Before / after green splits (seconds)
                                </div>
                                <table className="uf-table uf-inset">
                                  <thead>
                                    <tr>
                                      <th scope="col">Approach</th>
                                      <th scope="col" className="num">Current</th>
                                      <th scope="col" className="num">Recommended</th>
                                      <th scope="col" className="num">Change</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {DIRECTIONS.map(([k, label]) => {
                                      const before = r.currentTiming?.[k];
                                      const after = r.recommendedTiming?.[k];
                                      const delta =
                                        typeof before === 'number' && typeof after === 'number'
                                          ? after - before
                                          : null;
                                      return (
                                        <tr key={k}>
                                          <td>{label}</td>
                                          <td className="num">{before ?? '—'}</td>
                                          <td className="num text-paper">{after ?? '—'}</td>
                                          <td
                                            className={`num ${
                                              delta == null || delta === 0
                                                ? 'text-faint'
                                                : delta > 0
                                                  ? 'text-sev-low'
                                                  : 'text-sev-high'
                                            }`}
                                          >
                                            {delta == null
                                              ? '—'
                                              : `${delta > 0 ? '+' : ''}${delta}s`}
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                              <dl className="grid content-start gap-x-8 gap-y-3 text-[13px] sm:grid-cols-2">
                                <div className="sm:col-span-2">
                                  <dt className="uf-eyebrow">Rationale</dt>
                                  <dd className="mt-0.5 leading-relaxed text-paper">
                                    {r.rationale ?? '—'}
                                  </dd>
                                </div>
                                <div>
                                  <dt className="uf-eyebrow">Confidence</dt>
                                  <dd className="mt-0.5 text-paper">{r.confidence ?? '—'}</dd>
                                </div>
                                <div>
                                  <dt className="uf-eyebrow">Input provenance</dt>
                                  <dd className="mt-1">
                                    {r.syntheticInput ? (
                                      <ProvenanceTag kind="synthetic" label="Synthetic input" />
                                    ) : (
                                      <span className="text-paper">Uploaded data</span>
                                    )}
                                  </dd>
                                </div>
                                <div>
                                  <dt className="uf-eyebrow">Created by</dt>
                                  <dd className="uf-num mt-0.5 text-paper">
                                    {r.createdByUserId != null
                                      ? `User #${r.createdByUserId}${own ? ' (you)' : ''}`
                                      : '—'}
                                  </dd>
                                </div>
                                <div>
                                  <dt className="uf-eyebrow">Last updated</dt>
                                  <dd className="uf-num mt-0.5 text-paper">{fmtDT(r.updatedAt)}</dd>
                                </div>
                              </dl>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <ConfirmDialog
        open={confirm !== null}
        title={
          confirm?.action === 'apply'
            ? `Apply timing plan for ${confirm?.rec.intersectionId ?? ''}?`
            : `Reject recommendation #${confirm?.rec.id ?? ''}?`
        }
        detail={
          confirm?.action === 'apply'
            ? 'The recommended green splits become the active timing plan for this junction and an audit entry is recorded.'
            : 'The recommendation moves to Rejected and leaves the approval pipeline. The decision is recorded in the audit log.'
        }
        confirmLabel={confirm?.action === 'apply' ? 'Apply timing plan' : 'Reject'}
        danger={confirm?.action === 'reject'}
        busy={busy !== ''}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          const c = confirm;
          setConfirm(null);
          if (c) decide(c.rec, c.action);
        }}
      />
    </div>
  );
};

/* ============================================================
   Audit
   ============================================================ */

export const AuditView: React.FC = () => {
  const [filter, setFilter] = useState('');
  const { data, error, loading } = useLoad<{ entries: any[] }>(
    `/api/v1/audit-log?limit=200${filter ? `&action=${encodeURIComponent(filter)}` : ''}`,
    [filter],
  );
  const entries = data?.entries ?? [];

  return (
    <div>
      <PageHeader
        eyebrow="Administration · Audit"
        title="Audit register"
        description="Append-only record of workflow actions — incident transitions, approvals, timing-plan applications and configuration changes. Entries cannot be edited or deleted. Showing the latest 200."
      />
      <Panel
        eyebrow="Register"
        title="Audit entries"
        pad={false}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="audit-action-filter" className="uf-eyebrow">
              Filter by action
            </label>
            <span className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint"
                aria-hidden
              />
              <input
                id="audit-action-filter"
                className="uf-input w-72 pl-8 font-mono text-xs"
                placeholder="e.g. recommendation.applied"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </span>
            {filter && (
              <button
                type="button"
                className="uf-btn uf-btn-ghost px-2 py-1 text-xs"
                onClick={() => setFilter('')}
              >
                <X className="h-3.5 w-3.5" aria-hidden /> Clear
              </button>
            )}
          </div>
        }
      >
        {error ? (
          <div className="px-5 py-4">
            <ErrorState title="Could not load the audit log" detail={error} />
          </div>
        ) : loading && !data ? (
          <LoadingState label="Loading audit entries" />
        ) : entries.length === 0 ? (
          <EmptyState
            title={filter ? `No entries for action “${filter}”` : 'No audit entries yet'}
            detail={
              filter
                ? 'Check the action name, or clear the filter to see the full register.'
                : 'Workflow actions will appear here as they are recorded.'
            }
            action={
              filter ? (
                <button type="button" className="uf-btn" onClick={() => setFilter('')}>
                  Clear filter
                </button>
              ) : undefined
            }
          />
        ) : (
          <>
            <p className="border-b border-line-soft px-5 py-2.5 text-xs text-faint" aria-live="polite">
              <span className="uf-num text-steel">{entries.length}</span> entr
              {entries.length === 1 ? 'y' : 'ies'}
              {filter ? (
                <>
                  {' '}
                  matching action <span className="uf-num text-steel">{filter}</span>
                </>
              ) : (
                ' (latest first, capped at 200)'
              )}
              {loading ? ' · refreshing…' : ''}
            </p>
            <div className="max-h-[600px] overflow-auto">
              <table className="uf-table">
                <thead>
                  <tr>
                    <th scope="col">When</th>
                    <th scope="col">Actor</th>
                    <th scope="col">Action</th>
                    <th scope="col">Entity</th>
                    <th scope="col">Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((e) => {
                    const detail =
                      e.details == null
                        ? ''
                        : typeof e.details === 'string'
                          ? e.details
                          : JSON.stringify(e.details);
                    return (
                      <tr key={e.id}>
                        <td className="uf-num whitespace-nowrap text-xs">{fmtDT(e.createdAt)}</td>
                        <td className="whitespace-nowrap text-[13px]">
                          {e.actorUserId != null ? (
                            <span className="uf-num">User #{e.actorUserId}</span>
                          ) : (
                            <span className="text-faint">System</span>
                          )}
                        </td>
                        <td>
                          <span className="uf-num text-xs text-paper">{e.action}</span>
                        </td>
                        <td className="whitespace-nowrap text-[13px]">
                          {pretty(String(e.entityType ?? '—'))}
                          {e.entityId != null && e.entityId !== '' && (
                            <span className="uf-num ml-1.5 text-xs text-faint">#{e.entityId}</span>
                          )}
                        </td>
                        <td className="max-w-md">
                          {detail ? (
                            <span
                              className="uf-num block truncate text-[11px] text-steel"
                              title={detail}
                            >
                              {detail}
                            </span>
                          ) : (
                            <span className="text-faint">—</span>
                          )}
                          {e.requestId && (
                            <span className="uf-num mt-0.5 block text-[10px] text-faint">
                              req {e.requestId}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Panel>
      <p className="mt-3 flex items-center gap-2 text-xs text-faint">
        <ScrollText className="h-3.5 w-3.5" aria-hidden />
        Admin-only view. Actor IDs reference the user register; “System” marks automated entries
        such as SLA escalations.
      </p>
    </div>
  );
};

/* ============================================================
   Admin
   ============================================================ */

export const AdminView: React.FC = () => {
  const { data, error, loading, reload } = useLoad<{ users: any[] }>('/api/v1/users');
  const {
    data: config,
    error: configError,
    reload: reloadConfig,
  } = useLoad<{ incidentVcThreshold: number }>('/api/v1/config');
  const [threshold, setThreshold] = useState('');
  const [busy, setBusy] = useState('');
  const [confirmDeactivate, setConfirmDeactivate] = useState<any | null>(null);
  const toast = useToast();

  const users = data?.users ?? [];
  const active = users.filter((u) => u.isActive).length;
  const byRole = (role: string) => users.filter((u) => u.role === role).length;

  const toggleUser = async (u: any) => {
    setBusy(`user-${u.id}`);
    try {
      await apiJson(`/api/v1/users/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !u.isActive }),
      });
      toast('success', `${u.email} ${u.isActive ? 'deactivated' : 'activated'}`);
      reload();
    } catch (e) {
      toast('error', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy('');
    }
  };

  const saveThreshold = async () => {
    setBusy('threshold');
    try {
      await apiJson('/api/v1/config', {
        method: 'PATCH',
        body: JSON.stringify({ incidentVcThreshold: Number(threshold) }),
      });
      toast('success', 'Threshold updated (audited).');
      reloadConfig();
    } catch (e) {
      toast('error', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy('');
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow="Administration · Settings"
        title="Users & configuration"
        description="Manage who can sign in and the V/C threshold at which congestion auto-creates an incident. Changes take effect immediately and are written to the audit register."
      />

      <SummaryStrip>
        <SummaryCell>
          <Stat label="Registered users" value={users.length} detail={`${active} active`} />
        </SummaryCell>
        <SummaryCell>
          <Stat label="Admins" value={byRole('admin')} detail="Full access incl. audit & config" />
        </SummaryCell>
        <SummaryCell>
          <Stat label="Engineers" value={byRole('engineer')} detail="Create / approve / apply changes" />
        </SummaryCell>
        <SummaryCell>
          <Stat label="Operators" value={byRole('operator')} detail="Read-only in governance views" />
        </SummaryCell>
      </SummaryStrip>

      <div className="grid items-start gap-4 xl:grid-cols-[1fr_360px]">
        <Panel
          eyebrow="Access control"
          title="Users"
          pad={false}
          actions={<Users className="h-4 w-4 text-faint" aria-hidden />}
        >
          {error ? (
            <div className="px-5 py-4">
              <ErrorState title="Could not load users" detail={error} />
            </div>
          ) : loading && !data ? (
            <LoadingState label="Loading users" />
          ) : users.length === 0 ? (
            <EmptyState title="No users on record" />
          ) : (
            <div className="overflow-x-auto">
              <table className="uf-table">
                <thead>
                  <tr>
                    <th scope="col">User</th>
                    <th scope="col">Role</th>
                    <th scope="col">Status</th>
                    <th scope="col">Registered</th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id} className={u.isActive ? '' : 'opacity-60'}>
                      <td>
                        <span className="font-medium text-paper">{u.displayName}</span>
                        <span className="block text-xs text-faint">{u.email}</span>
                      </td>
                      <td>
                        <SeverityChip
                          severity={
                            u.role === 'admin'
                              ? 'moderate'
                              : u.role === 'engineer'
                                ? 'info'
                                : 'neutral'
                          }
                          label={pretty(String(u.role ?? '—'))}
                        />
                      </td>
                      <td>
                        <SeverityChip
                          severity={u.isActive ? 'low' : 'critical'}
                          label={u.isActive ? 'Active' : 'Inactive'}
                        />
                      </td>
                      <td className="uf-num whitespace-nowrap text-xs">{fmtDT(u.createdAt)}</td>
                      <td>
                        <button
                          type="button"
                          className={`uf-btn px-2.5 py-1 text-xs ${u.isActive ? 'uf-btn-danger' : ''}`}
                          disabled={busy === `user-${u.id}`}
                          onClick={() => (u.isActive ? setConfirmDeactivate(u) : toggleUser(u))}
                        >
                          {busy === `user-${u.id}`
                            ? 'Working…'
                            : u.isActive
                              ? 'Deactivate'
                              : 'Activate'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <Panel
          eyebrow="Incident automation"
          title="Configuration"
          actions={<Settings2 className="h-4 w-4 text-faint" aria-hidden />}
        >
          {configError ? (
            <ErrorState title="Could not load configuration" detail={configError} />
          ) : (
            <>
              <Stat
                label="Incident V/C threshold"
                value={config?.incidentVcThreshold ?? '…'}
                detail="Approaches at or above this volume/capacity ratio auto-create an incident on evaluation or from the live feed."
              />
              <div className="mt-5 border-t border-line-soft pt-4">
                <label htmlFor="incident-vc-threshold" className="uf-eyebrow">
                  New threshold
                </label>
                <div className="mt-2 flex items-center gap-2">
                  <input
                    id="incident-vc-threshold"
                    className="uf-input uf-num w-28"
                    type="number"
                    inputMode="decimal"
                    step="0.05"
                    value={threshold}
                    onChange={(e) => setThreshold(e.target.value)}
                    placeholder="1.0"
                    aria-describedby="threshold-hint"
                  />
                  <button
                    type="button"
                    className="uf-btn uf-btn-primary"
                    disabled={busy === 'threshold'}
                    onClick={saveThreshold}
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />
                    {busy === 'threshold' ? 'Saving…' : 'Save'}
                  </button>
                </div>
                <p id="threshold-hint" className="mt-2 text-xs leading-relaxed text-faint">
                  1.00 = demand equals capacity. Lower values raise incidents earlier; the change
                  is audited.
                </p>
              </div>
            </>
          )}
        </Panel>
      </div>

      <ConfirmDialog
        open={confirmDeactivate !== null}
        title={`Deactivate ${confirmDeactivate?.displayName ?? ''}?`}
        detail={`${confirmDeactivate?.email ?? ''} will no longer be able to sign in until reactivated. Existing incidents, approvals and audit entries are unaffected.`}
        confirmLabel="Deactivate user"
        danger
        busy={busy.startsWith('user-')}
        onCancel={() => setConfirmDeactivate(null)}
        onConfirm={() => {
          const u = confirmDeactivate;
          setConfirmDeactivate(null);
          if (u) toggleUser(u);
        }}
      />
    </div>
  );
};

/* ============================================================
   Notifications
   ============================================================ */

function notificationSeverity(type: string): Severity {
  const t = (type ?? '').toLowerCase();
  if (t.includes('breach') || t.includes('escalat')) return 'critical';
  if (t.includes('incident')) return 'high';
  if (t.includes('approv') || t.includes('applied')) return 'info';
  return 'neutral';
}

export const NotificationsBell: React.FC = () => {
  const { data, loading, reload } = useLoad<{ notifications: any[]; unread: number }>(
    '/api/v1/notifications',
  );
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const unread = data?.unread ?? 0;
  const now = Date.now();

  // Additive UX: close on outside click / Escape.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        className="uf-btn relative px-2.5"
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          reload();
        }}
      >
        <Bell className="h-4 w-4" aria-hidden />
        <span className="max-sm:hidden">Notifications</span>
        {unread > 0 && (
          <span
            className="uf-num absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-sev-critical px-1 text-[10px] font-bold text-white"
            aria-hidden
          >
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
      {open && (
        <div
          className="uf-panel-raised absolute right-0 z-50 mt-2 w-[min(384px,calc(100vw-32px))] shadow-2xl"
          role="region"
          aria-label="Notifications panel"
        >
          <div className="flex items-center justify-between border-b border-line-soft px-4 py-3">
            <span className="uf-title text-sm">Notifications</span>
            <span className="uf-num text-xs text-faint">
              {unread > 0 ? `${unread} unread` : 'All read'}
            </span>
          </div>
          <div className="max-h-[420px] overflow-y-auto">
            {loading && !data ? (
              <LoadingState label="Loading notifications" />
            ) : data && data.notifications.length === 0 ? (
              <EmptyState
                title="No notifications"
                detail="Incident, SLA and approval events addressed to you will appear here."
              />
            ) : (
              (data?.notifications ?? []).slice(0, 10).map((n) => (
                <article
                  key={n.id}
                  className={`border-b border-line-soft px-4 py-3 last:border-b-0 ${
                    n.readAt ? 'opacity-70' : 'bg-graphite-700/40'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <span
                      className={`mt-1.5 h-2 w-2 flex-none rounded-full ${
                        n.readAt ? 'bg-graphite-700' : 'bg-signal'
                      }`}
                      aria-hidden
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-medium leading-snug text-paper">
                        {n.title}
                        {!n.readAt && <span className="sr-only"> (unread)</span>}
                      </p>
                      <p className="mt-0.5 text-xs leading-relaxed text-steel">{n.body}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                        {n.type && (
                          <SeverityChip
                            severity={notificationSeverity(n.type)}
                            label={pretty(String(n.type).replace(/\./g, ' '))}
                          />
                        )}
                        {n.createdAt && (
                          <time
                            className="uf-num text-[11px] text-faint"
                            dateTime={n.createdAt}
                            title={fmtDT(n.createdAt)}
                          >
                            {ageLabel(n.createdAt, now)}
                          </time>
                        )}
                        {n.entityType && (
                          <span className="text-[11px] text-faint">
                            {pretty(String(n.entityType))}
                            {n.entityId != null && n.entityId !== '' ? ` #${n.entityId}` : ''}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </article>
              ))
            )}
          </div>
          {data && data.notifications.length > 10 && (
            <p className="border-t border-line-soft px-4 py-2.5 text-[11px] text-faint">
              Showing the 10 most recent of {data.notifications.length}.
            </p>
          )}
        </div>
      )}
    </div>
  );
};

/* ============================================================
   Live feed — operations monitoring
   ============================================================ */

function alertTier(vc: number): { severity: Severity; label: string } | null {
  if (vc >= 0.92) return { severity: 'critical', label: 'Critical' };
  if (vc >= 0.82) return { severity: 'high', label: 'High' };
  if (vc >= 0.65) return { severity: 'moderate', label: 'Moderate' };
  if (vc >= 0.5) return { severity: 'info', label: 'Informational' };
  return null;
}

export const LiveFeedView: React.FC<{
  tick: TelemetryTick | null;
  connection: string;
  running: boolean;
  incidentEvent: string;
  canControl: boolean;
  onControl: (action: 'start' | 'stop' | 'surge', extra?: Record<string, unknown>) => void;
}> = ({ tick, connection, running, incidentEvent, canControl, onControl }) => {
  const approaches = [...(tick?.approaches ?? [])].sort((a, b) => b.vcRatio - a.vcRatio);
  const alerts = approaches
    .map((a) => ({ approach: a, tier: alertTier(a.vcRatio) }))
    .filter((x): x is { approach: (typeof approaches)[number]; tier: NonNullable<ReturnType<typeof alertTier>> } =>
      x.tier !== null,
    );
  const connected = connection === 'connected';
  // Dot reflects real connection/running state only — never decorative.
  const dotClass = running && connected ? 'amber' : connected ? 'off' : 'red';

  return (
    <div>
      <PageHeader
        eyebrow="Operations · Live monitoring"
        title="Live operations feed"
        description="Per-approach loop-detector telemetry from the peak-pattern simulator. Severe and V/C-threshold breaches auto-create incidents. This is simulated telemetry, not field sensors."
        provenance="simulated"
        provenanceLabel="Simulated sensor feed"
        actions={
          <>
            <button
              type="button"
              className="uf-btn uf-btn-primary"
              disabled={!canControl || running}
              onClick={() => onControl('start', { intervalMs: 2000 })}
            >
              <Play className="h-4 w-4" aria-hidden /> Start feed
            </button>
            <button
              type="button"
              className="uf-btn"
              disabled={!canControl || !running}
              onClick={() => onControl('stop')}
            >
              <Square className="h-3.5 w-3.5" aria-hidden /> Stop
            </button>
            <Tooltip label="Inject a 2.1× demand surge at HYD-INT-01 (Cyber Towers)">
              <button
                type="button"
                className="uf-btn"
                disabled={!canControl}
                onClick={() =>
                  onControl('surge', { intersectionId: 'HYD-INT-01', multiplier: 2.1 })
                }
              >
                <Zap className="h-4 w-4" aria-hidden /> Surge Cyber Towers
              </button>
            </Tooltip>
          </>
        }
      />

      {/* Connection / running status — real state only */}
      <div
        className="uf-panel mb-4 flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-3.5"
        aria-live="polite"
      >
        <span className="flex items-center gap-2.5 text-[13px]">
          <span className={`uf-live-dot ${dotClass}`} aria-hidden />
          <span className="font-medium text-paper">
            {running ? 'Feed running' : tick ? 'Feed stopped — values frozen' : 'Feed idle'}
          </span>
        </span>
        <span className="flex items-center gap-2 text-[13px] text-steel">
          <Radio className="h-4 w-4 text-faint" aria-hidden />
          Connection: <span className="uf-num text-paper">{pretty(connection)}</span>
        </span>
        {tick ? (
          <>
            <span className="text-[13px] text-steel">
              Tick <span className="uf-num text-paper">#{tick.tick}</span>
            </span>
            <span className="text-[13px] text-steel">
              Simulated time <span className="uf-num text-paper">{tick.simTime}</span>
            </span>
          </>
        ) : (
          <span className="text-[13px] text-faint">No ticks received yet</span>
        )}
        <span className="ml-auto">
          <ProvenanceTag kind="simulated" label="Simulated — not field sensors" />
        </span>
        {!canControl && (
          <span className="flex w-full items-center gap-2 text-xs text-faint">
            <Lock className="h-3.5 w-3.5" aria-hidden />
            Operator role cannot control the feed — start, stop and surge require engineer or
            admin access.
          </span>
        )}
      </div>

      {incidentEvent && (
        <div
          className="mb-4 flex items-start gap-3 rounded-md border border-[rgba(233,161,59,0.45)] bg-[rgba(233,161,59,0.07)] px-4 py-3 text-[13px] text-paper"
          role="status"
          aria-live="polite"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 flex-none text-signal" aria-hidden />
          <span>{incidentEvent}</span>
        </div>
      )}

      {!tick ? (
        <Panel pad={false}>
          <EmptyState
            title="No telemetry yet"
            detail={
              canControl
                ? 'Start the feed to stream simulated per-approach telemetry (2-second ticks). Network summary, approach matrix and threshold alerts will appear here.'
                : 'The feed is not running. An engineer or admin can start it; telemetry, network summary and threshold alerts will then appear here.'
            }
            action={
              canControl ? (
                <button
                  type="button"
                  className="uf-btn uf-btn-primary"
                  disabled={running}
                  onClick={() => onControl('start', { intervalMs: 2000 })}
                >
                  <Play className="h-4 w-4" aria-hidden /> Start feed
                </button>
              ) : undefined
            }
          />
        </Panel>
      ) : (
        <>
          <SummaryStrip>
            <SummaryCell>
              <Stat
                label="Max V/C"
                value={tick.summary.maxVcRatio.toFixed(2)}
                severity={severityFromVc(tick.summary.maxVcRatio)}
                detail="Most saturated approach this tick"
              />
            </SummaryCell>
            <SummaryCell>
              <Stat
                label="Average V/C"
                value={tick.summary.avgVcRatio.toFixed(2)}
                severity={severityFromVc(tick.summary.avgVcRatio)}
                detail="Mean across reporting approaches"
              />
            </SummaryCell>
            <SummaryCell>
              <Stat
                label="Severe approaches"
                value={tick.summary.severeCount}
                severity={tick.summary.severeCount ? 'critical' : undefined}
                detail="At severe congestion this tick"
              />
            </SummaryCell>
            <SummaryCell>
              <Stat
                label="Approaches reporting"
                value={approaches.length}
                detail={`Tick #${tick.tick} · simulated time ${tick.simTime}`}
              />
            </SummaryCell>
          </SummaryStrip>

          <div className="grid items-start gap-4 xl:grid-cols-[1fr_340px]">
            <Panel
              eyebrow="Telemetry matrix"
              title="Approaches by saturation"
              pad={false}
              actions={
                <span className="flex items-center gap-2 text-xs text-faint">
                  <Activity className="h-3.5 w-3.5" aria-hidden />
                  Sorted by V/C, highest first · marker = capacity (1.00)
                </span>
              }
            >
              <div className="max-h-[560px] overflow-auto">
                <table className="uf-table">
                  <thead>
                    <tr>
                      <th scope="col">Junction</th>
                      <th scope="col">Approach</th>
                      <th scope="col" className="num">Veh/min</th>
                      <th scope="col" className="num">Capacity</th>
                      <th scope="col">V/C</th>
                      <th scope="col">Level</th>
                      <th scope="col" className="num">Queue</th>
                    </tr>
                  </thead>
                  <tbody>
                    {approaches.map((a) => (
                      <tr key={`${a.intersectionId}-${a.approach}`}>
                        <td>
                          <span className="font-medium text-paper">{a.intersectionName}</span>
                          <span className="block text-[11px] text-faint">
                            <span className="uf-num">{a.intersectionId}</span>
                            {a.roadName ? ` · ${a.roadName}` : ''}
                          </span>
                        </td>
                        <td className="whitespace-nowrap">
                          {a.approach}
                          {a.lanes ? (
                            <span className="block text-[11px] text-faint">{a.lanes} lanes</span>
                          ) : null}
                        </td>
                        <td className="num">{a.vehiclesPerMinute}</td>
                        <td className="num">{a.capacityPerMinute}</td>
                        <td>
                          <VcBar vc={a.vcRatio} />
                        </td>
                        <td>
                          <SeverityChip
                            severity={severityFromCongestion(a.congestionLevel)}
                            label={pretty(a.congestionLevel)}
                          />
                        </td>
                        <td className="num">{a.queueVehicles}</td>
                      </tr>
                    ))}
                    {approaches.length === 0 && (
                      <tr>
                        <td colSpan={7} className="px-5 py-8 text-center text-steel">
                          This tick carried no approach telemetry.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </Panel>

            <Panel
              eyebrow="Threshold alerts"
              title="Approaches over threshold"
              pad={false}
              actions={
                <span className="uf-num text-xs text-faint">
                  {alerts.length} active · {tick.simTime} sim
                </span>
              }
            >
              {alerts.length === 0 ? (
                <EmptyState
                  title="No threshold alerts"
                  detail="No approach is at or above V/C 0.50 on this tick."
                />
              ) : (
                <ul className="max-h-[560px] divide-y divide-line-soft overflow-y-auto" aria-live="polite">
                  {alerts.slice(0, 12).map(({ approach: a, tier }) => (
                    <li
                      key={`${a.intersectionId}-${a.approach}`}
                      className="flex items-start justify-between gap-3 px-5 py-3"
                    >
                      <div className="min-w-0">
                        <SeverityChip severity={tier.severity} label={tier.label} />
                        <p className="mt-1.5 truncate text-[13px] font-medium text-paper">
                          {a.intersectionName}
                        </p>
                        <p className="text-xs text-faint">
                          {a.approach} approach · queue{' '}
                          <span className="uf-num">{a.queueVehicles}</span> veh ·{' '}
                          <span className="uf-num">{tick.simTime}</span> sim
                        </p>
                      </div>
                      <div className="text-right">
                        <div className="uf-num text-base font-semibold text-paper">
                          {a.vcRatio.toFixed(2)}
                        </div>
                        <div className="uf-eyebrow">V/C</div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {alerts.length > 12 && (
                <p className="border-t border-line-soft px-5 py-2.5 text-[11px] text-faint">
                  Showing the 12 highest of {alerts.length} alerts — full set is in the telemetry
                  matrix.
                </p>
              )}
              <p className="flex items-start gap-2 border-t border-line-soft px-5 py-3 text-[11px] leading-relaxed text-faint">
                <History className="mt-0.5 h-3.5 w-3.5 flex-none" aria-hidden />
                Alerts are derived from the current simulated tick: Critical ≥ 0.92, High ≥ 0.82,
                Moderate ≥ 0.65, Informational ≥ 0.50 V/C.
              </p>
            </Panel>
          </div>
        </>
      )}

      <p className="mt-3 text-xs leading-relaxed text-faint">
        Simulated loop-detector telemetry (peak-pattern model), not field sensors. Severe /
        V/C-threshold breaches auto-create incidents in the Incidents register.
      </p>
    </div>
  );
};
