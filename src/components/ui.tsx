/**
 * UrbanFlow shared UI primitives — one visual language for every module.
 * Design tokens live in index.css (.uf-* classes + Tailwind @theme colours).
 * Pages compose these instead of inventing their own cards/chips/states.
 */
import React, { createContext, useCallback, useContext, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

/* ---------------- Severity ---------------- */

export type Severity = 'critical' | 'high' | 'moderate' | 'low' | 'info' | 'neutral';

export function severityFromCongestion(level?: string | null): Severity {
  switch ((level ?? '').toLowerCase()) {
    case 'severe':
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

export function severityFromVc(vc: number): Severity {
  if (vc >= 0.92) return 'critical';
  if (vc >= 0.82) return 'high';
  if (vc >= 0.65) return 'moderate';
  return 'low';
}

export const SeverityChip: React.FC<{ severity: Severity; label: string; dot?: boolean }> = ({
  severity,
  label,
  dot = true,
}) => (
  <span className={`uf-chip uf-sev-${severity}`}>
    {dot && <span className="dot" aria-hidden />}
    {label}
  </span>
);

/* ---------------- Data provenance ---------------- */

export type Provenance = 'observed' | 'synthetic' | 'simulated' | 'estimated' | 'ai';

const PROV_LABEL: Record<Provenance, string> = {
  observed: 'Observed',
  synthetic: 'Synthetic demo',
  simulated: 'Simulated',
  estimated: 'Model estimate',
  ai: 'AI-generated',
};

export const ProvenanceTag: React.FC<{ kind: Provenance; label?: string; title?: string }> = ({
  kind,
  label,
  title,
}) => (
  <span className={`uf-prov uf-prov-${kind}`} title={title}>
    {label ?? PROV_LABEL[kind]}
  </span>
);

/* ---------------- Layout primitives ---------------- */

export const PageHeader: React.FC<{
  eyebrow: string;
  title: string;
  description?: string;
  provenance?: Provenance;
  provenanceLabel?: string;
  actions?: React.ReactNode;
}> = ({ eyebrow, title, description, provenance, provenanceLabel, actions }) => (
  <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-3">
        <span className="uf-eyebrow">{eyebrow}</span>
        {provenance && <ProvenanceTag kind={provenance} label={provenanceLabel} />}
      </div>
      <h2 className="uf-page-title mt-1.5">{title}</h2>
      {description && <p className="uf-sub mt-1 max-w-3xl">{description}</p>}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </header>
);

export const Panel: React.FC<{
  title?: string;
  eyebrow?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  pad?: boolean;
}> = ({ title, eyebrow, actions, children, className = '', pad = true }) => (
  <section className={`uf-panel ${className}`}>
    {(title || eyebrow || actions) && (
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-soft px-5 py-3.5">
        <div>
          {eyebrow && <div className="uf-eyebrow">{eyebrow}</div>}
          {title && <h3 className="uf-title mt-0.5">{title}</h3>}
        </div>
        {actions}
      </div>
    )}
    <div className={pad ? 'px-5 py-4' : ''}>{children}</div>
  </section>
);

export const Stat: React.FC<{
  label: string;
  value: React.ReactNode;
  unit?: string;
  detail?: string;
  severity?: Severity;
}> = ({ label, value, unit, detail, severity }) => (
  <div className="min-w-0">
    <div className="uf-eyebrow">{label}</div>
    <div className="mt-1.5 flex items-baseline gap-1.5">
      <span
        className="uf-kpi"
        style={
          severity && severity !== 'neutral'
            ? { color: `var(--color-sev-${severity})` }
            : undefined
        }
      >
        {value}
      </span>
      {unit && <span className="uf-num text-xs text-faint">{unit}</span>}
    </div>
    {detail && <p className="mt-1 text-xs leading-relaxed text-steel">{detail}</p>}
  </div>
);

/* ---------------- States ---------------- */

export const EmptyState: React.FC<{
  title: string;
  detail?: string;
  action?: React.ReactNode;
}> = ({ title, detail, action }) => (
  <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
    <Info className="mb-3 h-5 w-5 text-faint" aria-hidden />
    <p className="text-sm font-medium text-paper">{title}</p>
    {detail && <p className="mt-1 max-w-md text-xs leading-relaxed text-steel">{detail}</p>}
    {action && <div className="mt-4">{action}</div>}
  </div>
);

export const ErrorState: React.FC<{ title: string; detail?: string; action?: React.ReactNode }> = ({
  title,
  detail,
  action,
}) => (
  <div
    role="alert"
    className="flex items-start gap-3 rounded-md border border-[rgba(229,72,77,0.4)] bg-[rgba(229,72,77,0.07)] px-4 py-3.5"
  >
    <AlertTriangle className="mt-0.5 h-4 w-4 flex-none text-sev-critical" aria-hidden />
    <div className="min-w-0 flex-1">
      <p className="text-sm font-medium text-paper">{title}</p>
      {detail && <p className="mt-0.5 text-xs leading-relaxed text-steel">{detail}</p>}
    </div>
    {action}
  </div>
);

export const LoadingState: React.FC<{ label?: string }> = ({ label = 'Loading' }) => (
  <div className="flex items-center justify-center gap-3 px-6 py-12" role="status" aria-label={label}>
    <span className="uf-spinner" aria-hidden />
    <span className="uf-num text-xs tracking-wide text-steel">{label}…</span>
  </div>
);

/* ---------------- Tooltip (title-attribute free, keyboard reachable) ---------------- */

export const Tooltip: React.FC<{ label: string; children: React.ReactNode }> = ({
  label,
  children,
}) => (
  <span className="group relative inline-flex">
    {children}
    <span
      role="tooltip"
      className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-2 hidden -translate-x-1/2 whitespace-nowrap rounded border border-line bg-graphite-750 px-2.5 py-1.5 text-[11px] text-paper shadow-xl group-hover:block group-focus-within:block"
    >
      {label}
    </span>
  </span>
);

/* ---------------- Confirmation dialog ---------------- */

export const ConfirmDialog: React.FC<{
  open: boolean;
  title: string;
  detail?: string;
  confirmLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({ open, title, detail, confirmLabel = 'Confirm', danger, busy, onConfirm, onCancel }) => {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/65 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onCancel}
    >
      <div
        className="uf-panel-raised w-full max-w-md p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="uf-title text-base">{title}</h3>
        {detail && <p className="mt-2 text-[13px] leading-relaxed text-steel">{detail}</p>}
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" className="uf-btn" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className={danger ? 'uf-btn uf-btn-danger' : 'uf-btn uf-btn-primary'}
            onClick={onConfirm}
            disabled={busy}
            autoFocus
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};

/* ---------------- Toasts ---------------- */

interface Toast {
  id: number;
  kind: 'success' | 'error' | 'info';
  message: string;
}

const ToastContext = createContext<(kind: Toast['kind'], message: string) => void>(() => {});
export const useToast = () => useContext(ToastContext);

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((kind: Toast['kind'], message: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, kind, message }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5200);
  }, []);
  const dismiss = (id: number) => setToasts((t) => t.filter((x) => x.id !== id));
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-5 right-5 z-[100] flex w-[min(360px,calc(100vw-40px))] flex-col gap-2" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="uf-panel-raised pointer-events-auto flex items-start gap-3 px-4 py-3 shadow-2xl"
            role="status"
          >
            {t.kind === 'success' && <CheckCircle2 className="mt-0.5 h-4 w-4 flex-none text-sev-low" aria-hidden />}
            {t.kind === 'error' && <AlertTriangle className="mt-0.5 h-4 w-4 flex-none text-sev-critical" aria-hidden />}
            {t.kind === 'info' && <Info className="mt-0.5 h-4 w-4 flex-none text-sev-info" aria-hidden />}
            <p className="min-w-0 flex-1 text-[13px] leading-snug text-paper">{t.message}</p>
            <button
              type="button"
              aria-label="Dismiss notification"
              className="flex-none text-faint hover:text-paper"
              onClick={() => dismiss(t.id)}
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
};

/* ---------------- Formatting helpers ---------------- */

export const fmtInt = (n: number) => Math.round(n).toLocaleString('en-IN');
export const fmtVc = (vc: number) => vc.toFixed(2);
export function fmtTimeIST(d: Date = new Date()): string {
  return d.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZone: 'Asia/Kolkata',
  });
}
export function fmtDateIST(d: Date = new Date()): string {
  return d.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
}
