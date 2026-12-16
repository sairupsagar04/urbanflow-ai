import React, { useState } from 'react';
import { ArrowRight, Camera, Gauge, Radio, ShieldCheck } from 'lucide-react';
import { login, type SessionUser } from '../api/auth';
import { BrandMark } from './Navbar';
import { ErrorState } from './ui';

const DEMO = [
  ['operator@urbanflow.demo', 'Operator', 'View, upload, work incidents'],
  ['engineer@urbanflow.demo', 'Engineer', 'Create and submit timing changes'],
  ['engineer2@urbanflow.demo', 'Engineer Two', 'Approves Engineer One’s drafts'],
  ['admin@urbanflow.demo', 'Admin', 'Users, configuration, audit log'],
] as const;

const CAPABILITIES = [
  {
    icon: Gauge,
    title: 'Signal optimisation',
    detail: 'Webster green-split engineering with before/after queue simulation.',
  },
  {
    icon: Camera,
    title: 'Computer-vision detection',
    detail: 'In-browser YOLO vehicle counting — density from measured occupancy.',
  },
  {
    icon: ShieldCheck,
    title: 'Governed workflow',
    detail: 'Incidents, approvals and an append-only audit trail for every change.',
  },
  {
    icon: Radio,
    title: 'Operations monitoring',
    detail: 'Network status, bottleneck risk and a clearly labelled simulated feed.',
  },
];

export const LoginView: React.FC<{
  onLogin: (user: SessionUser) => void;
  onLocalDemo: () => void;
}> = ({ onLogin, onLocalDemo }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      onLogin(await login(email, password));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-screen bg-graphite-950 lg:grid-cols-[1.15fr_1fr]">
      {/* Product panel */}
      <section className="relative hidden flex-col justify-between overflow-hidden border-r border-line-soft bg-graphite-900 px-12 py-10 lg:flex">
        {/* Faint road-grid backdrop: structure, not decoration */}
        <svg
          aria-hidden
          className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.55]"
          preserveAspectRatio="none"
          viewBox="0 0 800 900"
        >
          <defs>
            <pattern id="uf-grid" width="64" height="64" patternUnits="userSpaceOnUse">
              <path d="M64 0H0v64" fill="none" stroke="#161e29" strokeWidth="1" />
            </pattern>
          </defs>
          <rect width="800" height="900" fill="url(#uf-grid)" />
          <path d="M-40 640 C 220 560, 420 700, 840 470" fill="none" stroke="#232f40" strokeWidth="26" />
          <path d="M-40 640 C 220 560, 420 700, 840 470" fill="none" stroke="#3a4a61" strokeWidth="1.5" strokeDasharray="14 12" />
          <path d="M240 940 C 300 640, 260 380, 420 -40" fill="none" stroke="#1d2836" strokeWidth="20" />
          <path d="M240 940 C 300 640, 260 380, 420 -40" fill="none" stroke="#33445c" strokeWidth="1.5" strokeDasharray="14 12" />
          <circle cx="352" cy="612" r="7" fill="#e5484d" />
          <circle cx="352" cy="612" r="16" fill="none" stroke="#e5484d" strokeOpacity="0.45" />
          <circle cx="560" cy="540" r="6" fill="#e9a13b" />
          <circle cx="300" cy="430" r="6" fill="#3d9d74" />
        </svg>

        <div className="relative flex items-center gap-3">
          <BrandMark size={40} />
          <div className="leading-tight">
            <div className="text-lg font-bold tracking-tight text-paper">
              UrbanFlow <span className="text-signal">AI</span>
            </div>
            <div className="uf-eyebrow mt-0.5">Traffic Intelligence Platform</div>
          </div>
        </div>

        <div className="relative max-w-xl">
          <h1 className="text-[34px] font-bold leading-[1.12] tracking-tight text-paper">
            Metropolitan traffic operations,
            <br />
            engineered for control rooms.
          </h1>
          <p className="mt-4 max-w-lg text-[15px] leading-relaxed text-steel">
            Congestion intelligence, signal-timing engineering and governed incident workflow
            for urban transportation authorities — with synthetic, simulated and measured data
            distinguished at every step.
          </p>
          <div className="mt-10 grid grid-cols-2 gap-x-8 gap-y-6">
            {CAPABILITIES.map(({ icon: Icon, title, detail }) => (
              <div key={title}>
                <Icon className="h-4.5 w-4.5 text-signal" aria-hidden />
                <h2 className="mt-2 text-sm font-semibold text-paper">{title}</h2>
                <p className="mt-1 text-xs leading-relaxed text-faint">{detail}</p>
              </div>
            ))}
          </div>
        </div>

        <p className="relative text-[11px] text-faint">
          Demonstration environment · Hyderabad Metropolitan coverage · Synthetic demo data is
          labelled throughout the product.
        </p>
      </section>

      {/* Sign-in panel */}
      <section className="flex items-center justify-center px-5 py-10">
        <div className="w-full max-w-[420px]">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <BrandMark size={38} />
            <div className="leading-tight">
              <div className="text-base font-bold text-paper">
                UrbanFlow <span className="text-signal">AI</span>
              </div>
              <div className="uf-eyebrow">Traffic Intelligence Platform</div>
            </div>
          </div>

          <span className="uf-eyebrow">Operations console</span>
          <h2 className="mt-2 text-2xl font-bold tracking-tight text-paper">Sign in</h2>
          <p className="mt-1.5 text-[13px] text-steel">
            Access is role-based. Your permissions determine which modules and actions are available.
          </p>

          <form
            className="mt-7 space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <div>
              <label htmlFor="uf-email" className="uf-eyebrow mb-1.5 block">
                Email
              </label>
              <input
                id="uf-email"
                className="uf-input w-full py-2.5"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="username"
                inputMode="email"
                placeholder="operator@urbanflow.demo"
                required
              />
            </div>
            <div>
              <label htmlFor="uf-password" className="uf-eyebrow mb-1.5 block">
                Password
              </label>
              <input
                id="uf-password"
                type="password"
                className="uf-input w-full py-2.5"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
            </div>

            {error && <ErrorState title="Sign-in failed" detail={error} />}

            <button
              type="submit"
              className="uf-btn uf-btn-primary w-full justify-center py-2.5 text-sm"
              disabled={busy}
            >
              {busy ? 'Signing in…' : 'Sign in'}
              {!busy && <ArrowRight className="h-4 w-4" aria-hidden />}
            </button>
          </form>

          <div className="mt-8 border-t border-line-soft pt-5">
            <div className="flex items-baseline justify-between gap-3">
              <span className="uf-eyebrow">Seeded demo accounts</span>
              <span className="uf-num text-[11px] text-faint">password: Demo@1234</span>
            </div>
            <ul className="mt-3 divide-y divide-line-soft rounded-md border border-line-soft">
              {DEMO.map(([demoEmail, role, label]) => (
                <li key={demoEmail}>
                  <button
                    type="button"
                    className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left hover:bg-graphite-800"
                    onClick={() => {
                      setEmail(demoEmail);
                      setPassword('Demo@1234');
                    }}
                    title={`Fill credentials for ${role}`}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-medium text-paper">
                        {demoEmail}
                      </span>
                      <span className="block truncate text-[11px] text-faint">{label}</span>
                    </span>
                    <span className="uf-chip uf-sev-neutral flex-none">{role}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <button
            type="button"
            className="uf-btn mt-5 w-full justify-center py-2.5"
            onClick={onLocalDemo}
          >
            Continue in local demo mode
          </button>
          <p className="mt-2 text-center text-[11px] leading-relaxed text-faint">
            No database required. Nothing persists; analytics are computed in your browser and
            labelled as local fallback.
          </p>
        </div>
      </section>
    </div>
  );
};
