import React, { useState, useMemo, useEffect } from 'react';
import { TrafficRecord, AIExplanationResponse, ImageAnalysisResponse } from './types';
import { INITIAL_DEMO_RECORDS, generateHyderabadDemoData } from './data/demoDataset';
import { detectBottlenecks, analyzePeakPeriods } from './utils/trafficAnalytics';
import { generateSignalRecommendations } from './utils/signalOptimizer';
import { runQueueSimulation } from './utils/trafficSimulator';
import { fetchAIExplanation } from './utils/aiExplainer';
import { fetchAnalyticsSummary } from './api/client';
import { useLiveFeed } from './api/liveFeed';

import { Navbar } from './components/Navbar';
import { Sidebar, TabType } from './components/Sidebar';
import { ImageTrafficAnalyzer } from './components/ImageTrafficAnalyzer';
import { OverviewDashboard } from './components/OverviewDashboard';
import { DataUpload } from './components/DataUpload';
import { TrafficAnalysis } from './components/TrafficAnalysis';
import { BottlenecksView } from './components/BottlenecksView';
import { SignalOptimizationView } from './components/SignalOptimizationView';
import { SimulationView } from './components/SimulationView';
import { MapView } from './components/MapView';
import { AIInsightsView } from './components/AIInsightsView';
import { ReportsView } from './components/ReportsView';
import { AssumptionsView } from './components/AssumptionsView';
import { LoginView } from './components/LoginView';
import {
  AdminView, ApprovalsView, AuditView, IncidentsView, LiveFeedView, NotificationsBell,
} from './components/WorkflowViews';
import {
  getAccessToken, getUser, logout, restoreSession, subscribeAuth, type SessionUser,
} from './api/auth';
import { ProvenanceTag, ToastProvider } from './components/ui';

export default function App() {
  const [activeTab, setActiveTab] = useState<TabType>('overview');
  const [records, setRecords] = useState<TrafficRecord[]>(INITIAL_DEMO_RECORDS);
  const [aiResponse, setAiResponse] = useState<AIExplanationResponse | null>(null);
  const [isLoadingAI, setIsLoadingAI] = useState<boolean>(false);
  const [isDemoData, setIsDemoData] = useState<boolean>(true);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [localDemo, setLocalDemo] = useState(false);
  const live = useLiveFeed(getAccessToken(), Boolean(user) || localDemo);

  useEffect(() => {
    restoreSession().then((restored) => {
      setUser(restored);
      setAuthChecked(true);
    });
    return subscribeAuth(() => setUser(getUser()));
  }, []);

  // Local compute renders instantly and is the honest fallback if the
  // Phase 2 analytics API is unreachable; the API result (same pure
  // functions, server-side, cache-aside) replaces it when it lands.
  const localPeaks = useMemo(() => analyzePeakPeriods(records), [records]);
  const localBottlenecks = useMemo(() => detectBottlenecks(records), [records]);
  const localRecommendations = useMemo(
    () => generateSignalRecommendations(records),
    [records],
  );
  const localSimResults = useMemo(
    () => localRecommendations.map((rec) => runQueueSimulation(records, rec)),
    [records, localRecommendations],
  );

  const [apiAnalytics, setApiAnalytics] = useState<null | {
    peaks: typeof localPeaks;
    bottlenecks: typeof localBottlenecks;
    recommendations: typeof localRecommendations;
    simResults: typeof localSimResults;
    cache: 'hit' | 'miss';
  }>(null);
  const [analyticsSource, setAnalyticsSource] = useState<'api' | 'local-fallback' | 'loading'>(
    'loading',
  );

  useEffect(() => {
    let cancelled = false;
    setAnalyticsSource('loading');
    fetchAnalyticsSummary(records, isDemoData ? 'demo' : 'upload')
      .then((summary) => {
        if (cancelled) return;
        setApiAnalytics({
          peaks: summary.peakPeriods as typeof localPeaks,
          bottlenecks: summary.bottlenecks as typeof localBottlenecks,
          recommendations: summary.recommendations as typeof localRecommendations,
          simResults: summary.simResults as typeof localSimResults,
          cache: summary.cache,
        });
        setAnalyticsSource('api');
      })
      .catch(() => {
        if (cancelled) return;
        setApiAnalytics(null);
        setAnalyticsSource('local-fallback');
      });
    return () => {
      cancelled = true;
    };
  }, [records, isDemoData]);

  const peaks = apiAnalytics?.peaks ?? localPeaks;
  const staticBottlenecks = apiAnalytics?.bottlenecks ?? localBottlenecks;
  // When the simulated feed runs, bottleneck view reflects live ticks.
  const bottleneckData = live.running && live.tick
    ? {
        bottlenecks: live.tick.approaches
          .filter((a) => a.congestionLevel === 'High' || a.congestionLevel === 'Severe' || a.vcRatio >= 0.78)
          .map((a, idx) => ({
            rank: idx + 1,
            intersection_id: a.intersectionId,
            intersection_name: a.intersectionName,
            approach: a.approach,
            road_name: a.roadName,
            vehicles_per_min: a.vehiclesPerMinute,
            capacity_per_min: a.capacityPerMinute,
            vc_ratio: a.vcRatio,
            congestion_level: a.congestionLevel,
            queue_growth_rate: Math.max(0, a.vehiclesPerMinute - Math.round(a.capacityPerMinute * 0.45)),
            avg_delay_sec: Math.round(a.vcRatio * 60),
            incident: 'None (simulated feed)',
          }))
          .sort((x, y) => y.vc_ratio - x.vc_ratio),
        bottleneckCount: live.tick.approaches.filter(
          (a) => a.congestionLevel === 'High' || a.congestionLevel === 'Severe' || a.vcRatio >= 0.78,
        ).length,
        severeCount: live.tick.summary.severeCount,
        highCount: live.tick.approaches.filter((a) => a.congestionLevel === 'High').length,
      }
    : staticBottlenecks;
  const recommendations = apiAnalytics?.recommendations ?? localRecommendations;
  const simResults = apiAnalytics?.simResults ?? localSimResults;

  const intersectionCount = useMemo(() => {
    return new Set(records.map((r) => r.intersection_id)).size;
  }, [records]);

  // Handler to fetch AI Insights
  const handleGenerateAI = async () => {
    setIsLoadingAI(true);
    try {
      const res = await fetchAIExplanation(recommendations, simResults);
      setAiResponse(res);
    } catch (err) {
      console.error('Failed to fetch AI insights', err);
    } finally {
      setIsLoadingAI(false);
    }
  };

  // Initial load of AI explanation
  useEffect(() => {
    handleGenerateAI();
  }, [recommendations, simResults]);

  const handleDataLoaded = (newRecords: TrafficRecord[]) => {
    setRecords(newRecords);
    setIsDemoData(false);
  };

  const handleResetDemo = () => {
    setRecords(generateHyderabadDemoData());
    setIsDemoData(true);
  };

  const handleImageAnalysisComplete = (imgResults: ImageAnalysisResponse) => {
    // Optionally update current active junction records based on detected image timings
    // Only measured approaches update the demo junction; unmeasured
    // approaches keep their existing (synthetic, labelled) values.
    const baseDemandMap: Record<string, number> = {};
    (['north', 'south', 'east', 'west'] as const).forEach((key) => {
      const r = imgResults[key];
      if (r) {
        const label = key.charAt(0).toUpperCase() + key.slice(1);
        baseDemandMap[label] = Math.round((r.greenTime / 60) * 110);
      }
    });

    setRecords((prevRecords) => {
      return prevRecords.map((r) => {
        if (r.intersection_id === 'HYD-INT-01' && baseDemandMap[r.approach] !== undefined) {
          return {
            ...r,
            vehicles_per_minute: Math.max(10, baseDemandMap[r.approach]),
          };
        }
        return r;
      });
    });
  };

  if (!authChecked) {
    return (
      <div className="flex min-h-screen items-center justify-center gap-3 bg-graphite-950" role="status">
        <span className="uf-spinner" aria-hidden />
        <span className="uf-num text-xs tracking-wide text-steel">RESTORING SESSION…</span>
      </div>
    );
  }
  if (!user && !localDemo) {
    return (
      <LoginView
        onLogin={(u) => setUser(u)}
        onLocalDemo={() => setLocalDemo(true)}
      />
    );
  }

  return (
    <ToastProvider>
    <div className="flex min-h-screen flex-col bg-graphite-950 font-sans text-paper antialiased">
      <Navbar
        onLoadDemo={handleResetDemo}
        recordCount={records.length}
        intersectionCount={intersectionCount}
        feedRunning={live.running}
        feedConnected={live.connection === 'connected'}
      />

      {/* Main Container with Sidebar + Content */}
      <div className="flex-1 flex flex-col md:flex-row">
        {/* Navigation Sidebar */}
        <Sidebar
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          bottleneckCount={bottleneckData.bottleneckCount}
          role={user?.role ?? null}
        />

        {/* Dynamic View Content Area */}
        <main className="mx-auto w-full max-w-[1440px] flex-1 overflow-x-hidden bg-graphite-850 px-4 py-6 sm:px-6 lg:px-8">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              {user ? (
                <>
                  <span
                    aria-hidden
                    className="flex h-8 w-8 flex-none items-center justify-center rounded-full border border-line bg-graphite-700 text-[11px] font-bold text-paper"
                  >
                    {user.displayName.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()}
                  </span>
                  <span className="min-w-0 leading-tight">
                    <span className="block truncate text-[13px] font-semibold text-paper">{user.displayName}</span>
                    <span className="block truncate text-[11px] text-faint">
                      {user.email} · <span className="capitalize">{user.role}</span>
                    </span>
                  </span>
                </>
              ) : (
                <>
                  <ProvenanceTag kind="synthetic" label="Local demo mode" />
                  <span className="text-xs text-steel">Not signed in — nothing persists.</span>
                </>
              )}
            </div>
            <span className="flex items-center gap-2">
              {user && <NotificationsBell />}
              {user ? (
                <button type="button" className="uf-btn" onClick={() => logout()}>
                  Sign out
                </button>
              ) : (
                <button type="button" className="uf-btn" onClick={() => setLocalDemo(false)}>
                  Sign in
                </button>
              )}
            </span>
          </div>
          {isDemoData && activeTab !== 'image-analysis' && (
            <div
              className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md border border-[rgba(217,164,65,0.35)] bg-[rgba(217,164,65,0.06)] px-4 py-2.5 text-xs text-steel"
              role="note"
            >
              <ProvenanceTag kind="synthetic" />
              <span>
                6 generated Hyderabad junctions — not field measurements. Upload real counts in
                Dataset to replace them.
              </span>
              <span className="uf-num ml-auto text-[11px] text-faint">
                Analytics:{' '}
                {analyticsSource === 'api'
                  ? `server API · cache ${apiAnalytics?.cache}`
                  : analyticsSource === 'loading'
                    ? 'contacting server API…'
                    : 'local fallback · computed in browser'}
              </span>
            </div>
          )}
          <div key={activeTab} className="uf-page">
          {activeTab === 'image-analysis' && (
            <ImageTrafficAnalyzer onAnalysisComplete={handleImageAnalysisComplete} />
          )}

          {activeTab === 'overview' && (
            <OverviewDashboard
              records={records}
              peaks={peaks}
              bottlenecks={bottleneckData.bottlenecks}
              bottleneckCount={bottleneckData.bottleneckCount}
              simResults={simResults}
              onNavigateToTab={setActiveTab}
            />
          )}

          {activeTab === 'upload' && (
            <DataUpload
              onDataLoaded={handleDataLoaded}
              onResetDemo={handleResetDemo}
              currentRecordCount={records.length}
            />
          )}

          {activeTab === 'analysis' && (
            <TrafficAnalysis records={records} peaks={peaks} />
          )}

          {activeTab === 'bottlenecks' && (
            <BottlenecksView bottlenecks={bottleneckData.bottlenecks} />
          )}

          {activeTab === 'signal' && (
            <SignalOptimizationView recommendations={recommendations} records={records} />
          )}

          {activeTab === 'simulation' && (
            <SimulationView
              simResults={simResults}
              recommendations={recommendations}
            />
          )}

          {activeTab === 'map' && (
            <MapView
              bottlenecks={bottleneckData.bottlenecks}
              recommendations={recommendations}
            />
          )}

          {activeTab === 'ai' && (
            <AIInsightsView
              recommendations={recommendations}
              simResults={simResults}
              aiResponse={aiResponse}
              onRefreshAI={handleGenerateAI}
              isLoading={isLoadingAI}
            />
          )}

          {activeTab === 'reports' && (
            <ReportsView
              recommendations={recommendations}
              simResults={simResults}
            />
          )}

          {activeTab === 'assumptions' && <AssumptionsView />}
          {activeTab === 'live' && (
            <LiveFeedView
              tick={live.tick}
              connection={live.connection}
              running={live.running}
              incidentEvent={live.incidentEvent}
              canControl={!user || user.role !== 'operator'}
              onControl={live.control}
            />
          )}
          {activeTab === 'incidents' && user && <IncidentsView user={user} records={records} />}
          {activeTab === 'approvals' && user && (
            <ApprovalsView user={user} recommendations={recommendations} synthetic={isDemoData} />
          )}
          {activeTab === 'audit' && user?.role === 'admin' && <AuditView />}
          {activeTab === 'admin' && user?.role === 'admin' && <AdminView />}
          </div>
        </main>
      </div>

      <footer className="border-t border-line-soft bg-graphite-900 px-6 py-4">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 text-[11px] text-faint">
          <span>UrbanFlow AI · Traffic Intelligence Platform</span>
          <span>
            Synthetic, simulated and AI-generated outputs are labelled in-product. Signal changes
            require human approval before application.
          </span>
        </div>
      </footer>
    </div>
    </ToastProvider>
  );
}
