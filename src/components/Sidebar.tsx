import React from 'react';
import {
  Activity,
  BarChart3,
  Camera,
  ClipboardCheck,
  Database,
  FileText,
  FlaskConical,
  Gauge,
  Info,
  LayoutDashboard,
  Map as MapIcon,
  Radio,
  ScrollText,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  TriangleAlert,
} from 'lucide-react';

export type TabType =
  | 'image-analysis'
  | 'overview'
  | 'upload'
  | 'analysis'
  | 'bottlenecks'
  | 'signal'
  | 'simulation'
  | 'map'
  | 'ai'
  | 'reports'
  | 'assumptions'
  | 'incidents'
  | 'approvals'
  | 'audit'
  | 'admin'
  | 'live';

interface SidebarProps {
  activeTab: TabType;
  setActiveTab: (tab: TabType) => void;
  bottleneckCount: number;
  role?: 'operator' | 'engineer' | 'admin' | null;
}

interface NavItem {
  id: TabType;
  label: string;
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  badge?: string;
  hint?: string;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  setActiveTab,
  bottleneckCount,
  role,
}) => {
  const groups: Array<{ heading: string; items: NavItem[] }> = [
    {
      heading: 'Operations',
      items: [
        { id: 'overview', label: 'Control Center', icon: LayoutDashboard },
        { id: 'map', label: 'Network Map', icon: MapIcon },
        { id: 'live', label: 'Live Feed', icon: Radio, hint: 'Simulated telemetry stream' },
        {
          id: 'bottlenecks',
          label: 'Bottlenecks',
          icon: TriangleAlert,
          badge: bottleneckCount > 0 ? String(bottleneckCount) : undefined,
        },
        ...(role ? [{ id: 'incidents' as TabType, label: 'Incidents', icon: ShieldAlert }] : []),
      ],
    },
    {
      heading: 'Engineering',
      items: [
        { id: 'signal', label: 'Signal Optimisation', icon: SlidersHorizontal },
        { id: 'simulation', label: 'Simulation', icon: FlaskConical },
        ...(role ? [{ id: 'approvals' as TabType, label: 'Approvals', icon: ClipboardCheck }] : []),
        { id: 'image-analysis', label: 'Image Analysis', icon: Camera, hint: 'YOLO vehicle detection' },
      ],
    },
    {
      heading: 'Intelligence',
      items: [
        { id: 'analysis', label: 'Traffic Analytics', icon: BarChart3 },
        { id: 'ai', label: 'AI Insights', icon: Sparkles },
        { id: 'upload', label: 'Dataset', icon: Database },
        { id: 'reports', label: 'Reports', icon: FileText },
        { id: 'assumptions', label: 'Methodology', icon: Info },
      ],
    },
    ...(role === 'admin'
      ? [
          {
            heading: 'Administration',
            items: [
              { id: 'audit' as TabType, label: 'Audit Log', icon: ScrollText },
              { id: 'admin' as TabType, label: 'Admin', icon: Gauge },
            ],
          },
        ]
      : []),
  ];

  return (
    <aside
      className="flex w-full shrink-0 flex-col border-b border-line-soft bg-graphite-900 md:sticky md:top-[57px] md:h-[calc(100vh-57px)] md:w-[232px] md:border-b-0 md:border-r"
      aria-label="Primary"
    >
      <nav className="flex gap-1 overflow-x-auto px-3 py-3 md:flex-1 md:flex-col md:overflow-y-auto md:overflow-x-hidden">
        {groups.map((group) => (
          <div key={group.heading} className="flex shrink-0 gap-1 md:mb-5 md:flex-col">
            <div className="uf-eyebrow hidden px-2.5 pb-2 md:block">{group.heading}</div>
            {group.items.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  title={item.hint}
                  className={`group relative flex shrink-0 items-center gap-2.5 whitespace-nowrap rounded px-2.5 py-2 text-left text-[13px] ${
                    isActive
                      ? 'bg-graphite-700 font-semibold text-paper'
                      : 'font-medium text-steel hover:bg-graphite-800 hover:text-paper'
                  }`}
                >
                  {isActive && (
                    <span
                      aria-hidden
                      className="absolute left-0 top-1/2 hidden h-4 w-[2.5px] -translate-y-1/2 rounded bg-signal md:block"
                    />
                  )}
                  <Icon
                    aria-hidden
                    className={`h-4 w-4 flex-none ${isActive ? 'text-signal' : 'text-faint group-hover:text-steel'}`}
                  />
                  <span className="flex-1">{item.label}</span>
                  {item.badge !== undefined && (
                    <span
                      className="uf-num rounded-sm bg-[rgba(229,72,77,0.14)] px-1.5 py-px text-[10.5px] font-semibold text-[#f08387]"
                      aria-label={`${item.badge} active bottlenecks`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="hidden border-t border-line-soft px-5 py-4 md:block">
        <div className="flex items-center gap-2">
          <Activity className="h-3.5 w-3.5 text-faint" aria-hidden />
          <span className="uf-eyebrow">Coverage</span>
        </div>
        <p className="mt-1.5 text-xs font-medium text-paper">Hyderabad Metropolitan</p>
        <p className="mt-0.5 text-[11px] leading-relaxed text-faint">
          Webster green-split optimisation, queue simulation and computer-vision detection.
        </p>
      </div>
    </aside>
  );
};
