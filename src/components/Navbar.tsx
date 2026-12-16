import React, { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { fmtDateIST, fmtInt, fmtTimeIST } from './ui';

interface NavbarProps {
  onLoadDemo: () => void;
  recordCount: number;
  intersectionCount: number;
  /** Real feed state from App — the status dot is never decorative. */
  feedRunning?: boolean;
  feedConnected?: boolean;
}

/** Geometric junction mark: four approaches meeting at a signal node. */
export const BrandMark: React.FC<{ size?: number }> = ({ size = 34 }) => (
  <svg width={size} height={size} viewBox="0 0 36 36" role="img" aria-label="UrbanFlow AI">
    <rect x="1" y="1" width="34" height="34" rx="7" fill="#141a22" stroke="#2b3646" />
    <path d="M18 5v9M18 22v9M5 18h9M22 18h9" stroke="#5b6b7f" strokeWidth="3" strokeLinecap="round" />
    <circle cx="18" cy="18" r="4.2" fill="#e9a13b" />
    <circle cx="18" cy="18" r="1.7" fill="#14100a" />
  </svg>
);

export const Navbar: React.FC<NavbarProps> = ({
  onLoadDemo,
  recordCount,
  intersectionCount,
  feedRunning,
  feedConnected,
}) => {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const feedLabel = feedRunning
    ? 'Simulated feed running'
    : feedConnected
      ? 'Feed connected · idle'
      : 'Feed offline';

  return (
    <header className="sticky top-0 z-40 flex h-[57px] items-center justify-between gap-4 border-b border-line-soft bg-graphite-900 px-4 lg:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <BrandMark />
        <div className="min-w-0 leading-tight">
          <div className="flex items-baseline gap-2">
            <span className="text-[15px] font-bold tracking-tight text-paper">
              UrbanFlow <span className="text-signal">AI</span>
            </span>
            <span className="uf-eyebrow hidden lg:inline">Traffic Intelligence Platform</span>
          </div>
          <p className="hidden truncate text-[11px] text-faint sm:block">
            Smart City Traffic Intelligence &amp; Urban Mobility Management
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 sm:gap-3">
        <div
          className="hidden items-center gap-2 rounded border border-line-soft bg-graphite-800 px-3 py-1.5 md:flex"
          title="Junctions and records in the currently loaded dataset"
        >
          <span className="uf-num text-xs font-semibold text-paper">{intersectionCount}</span>
          <span className="text-[11px] text-faint">junctions</span>
          <span className="h-3 w-px bg-line" aria-hidden />
          <span className="uf-num text-xs font-semibold text-paper">{fmtInt(recordCount)}</span>
          <span className="text-[11px] text-faint">records</span>
        </div>

        <div
          className="hidden items-center gap-2 rounded border border-line-soft bg-graphite-800 px-3 py-1.5 sm:flex"
          title="Telemetry feed state (simulated sensor stream)"
        >
          <span
            className={`uf-live-dot ${feedRunning ? '' : feedConnected ? 'amber' : 'off'}`}
            aria-hidden
          />
          <span className="text-[11px] font-medium text-steel">{feedLabel}</span>
        </div>

        <div className="hidden text-right leading-tight xl:block" aria-label="Current time, India Standard Time">
          <div className="uf-num text-[13px] font-semibold text-paper">{fmtTimeIST(now)} IST</div>
          <div className="text-[10.5px] text-faint">{fmtDateIST(now)}</div>
        </div>

        <button
          type="button"
          onClick={onLoadDemo}
          className="uf-btn"
          title="Reload the synthetic Hyderabad demo dataset"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden />
          <span className="hidden sm:inline">Reset demo data</span>
          <span className="sm:hidden">Reset</span>
        </button>
      </div>
    </header>
  );
};
