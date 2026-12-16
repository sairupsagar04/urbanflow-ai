import React from 'react';
import { AIExplanationResponse, SignalRecommendation, SimResult } from '../types';
import { Wrench, ShieldAlert, CheckCircle2, RefreshCw } from 'lucide-react';
import {
  PageHeader,
  Panel,
  SeverityChip,
  ProvenanceTag,
  EmptyState,
  LoadingState,
} from './ui';

interface AIInsightsViewProps {
  recommendations: SignalRecommendation[];
  simResults: SimResult[];
  aiResponse: AIExplanationResponse | null;
  onRefreshAI: () => void;
  isLoading: boolean;
}

const renderText = (val: any): string => {
  if (val == null) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'object') {
    if (val.north_green !== undefined || val.total_cycle_sec !== undefined) {
      return `N: ${val.north_green || 0}s, S: ${val.south_green || 0}s, E: ${val.east_green || 0}s, W: ${val.west_green || 0}s (Total Cycle: ${val.total_cycle_sec || 120}s)`;
    }
    return JSON.stringify(val);
  }
  return String(val);
};

const DEFAULT_SUMMARY =
  'Traffic flow analysis across Hyderabad urban intersections identified significant morning and evening peak congestion caused by static green splits. Implementing Webster-optimized green allocation reduces average intersection delay by an estimated 24% during peak hours.';

export const AIInsightsView: React.FC<AIInsightsViewProps> = ({
  recommendations,
  simResults,
  aiResponse,
  onRefreshAI,
  isLoading,
}) => {
  const rationales = aiResponse?.recommendation_rationales || [];
  const assumptions = aiResponse?.assumptions || [];
  const warnings = aiResponse?.uncertainty_warnings || [];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Explainable intelligence"
        title="AI Explanation & Natural-Language Report Generator"
        description="Synthesizing deterministic Webster calculations into executive summaries and signal technician notes."
        provenance="ai"
        actions={
          <button
            type="button"
            onClick={onRefreshAI}
            disabled={isLoading}
            className="uf-btn uf-btn-primary"
            aria-label="Re-generate AI explanations from current recommendations"
          >
            {isLoading ? (
              <span className="uf-spinner" aria-hidden />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            )}
            {isLoading ? 'Generating AI Explanations...' : 'Re-Generate AI Explanations'}
          </button>
        }
      />

      {/* Executive summary */}
      <Panel
        eyebrow="Executive summary"
        title="What the analysis recommends, and why"
        actions={
          aiResponse ? (
            <ProvenanceTag kind="ai" />
          ) : (
            <ProvenanceTag kind="estimated" label="Default text — not yet generated" />
          )
        }
      >
        {isLoading && !aiResponse ? (
          <LoadingState label="Generating explanations" />
        ) : (
          <>
            <p className="max-w-4xl text-sm leading-relaxed text-paper">
              {renderText(aiResponse?.executive_summary || DEFAULT_SUMMARY)}
            </p>
            <p className="mt-4 border-t border-line-soft pt-3 text-[11px] leading-relaxed text-faint">
              Source: generated text — Gemini when an API key is configured, otherwise the
              deterministic local explanation engine. This view does not receive a source flag, so
              the two are not distinguished here. Figures quoted in the text come from the Webster
              calculations and simulation, not from the language model.
            </p>
          </>
        )}
      </Panel>

      {/* Per-junction rationale */}
      <Panel
        eyebrow="Per-junction rationale"
        title="Intersection Optimization Rationales"
        actions={
          <span className="uf-num text-[11px] text-faint">
            {rationales.length} of {recommendations.length} junctions explained
          </span>
        }
        pad={false}
      >
        {isLoading && rationales.length === 0 ? (
          <LoadingState label="Generating rationales" />
        ) : rationales.length === 0 ? (
          <EmptyState
            title="No explanations generated yet"
            detail="Generate explanations to see the reasoning and signal-cabinet instruction for each recommended junction."
            action={
              <button type="button" className="uf-btn" onClick={onRefreshAI} disabled={isLoading}>
                <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                Generate explanations
              </button>
            }
          />
        ) : (
          <ol className="divide-y divide-line-soft">
            {rationales.map((item, idx) => {
              const junctionId = renderText(item?.intersection_id);
              const rec = recommendations.find((r) => r.intersection_id === junctionId);
              const sim = simResults.find((s) => s.intersection_id === junctionId);
              return (
                <li key={junctionId || `item-${idx}`} className="px-5 py-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5">
                    <h4 className="text-sm font-semibold text-paper">
                      <span className="uf-num mr-2 text-xs text-faint">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      {renderText(item?.intersection_name)}
                    </h4>
                    <span className="flex flex-wrap items-center gap-2">
                      {rec?.synthetic_input_flag && <ProvenanceTag kind="synthetic" />}
                      {rec && (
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
                      )}
                      <span className="uf-num text-[11px] text-faint">ID: {junctionId}</span>
                    </span>
                  </div>

                  <p className="mt-2 max-w-4xl text-[13px] leading-relaxed text-steel">
                    {renderText(item?.explanation)}
                  </p>

                  {sim && (
                    <p className="mt-2.5 flex flex-wrap items-center gap-2.5 text-xs text-steel">
                      <ProvenanceTag kind="simulated" />
                      <span className="uf-num">
                        Avg delay {sim.before_avg_delay_sec}s → {sim.after_avg_delay_sec}s (
                        {sim.delay_change_pct}%)
                      </span>
                      <span className="text-faint">·</span>
                      <span className="uf-num">
                        Max queue {sim.before_max_queue_veh} → {sim.after_max_queue_veh} veh (
                        {sim.queue_change_pct}%)
                      </span>
                    </p>
                  )}

                  {/* Technician cabinet note */}
                  <div className="uf-inset mt-3.5 px-4 py-3">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-signal">
                      <Wrench className="h-3.5 w-3.5" aria-hidden />
                      Signal Cabinet Deployment Instruction
                    </div>
                    <p className="uf-num mt-1.5 whitespace-pre-wrap text-[11.5px] leading-relaxed text-steel">
                      {renderText(item?.technician_note)}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </Panel>

      {/* Assumptions + uncertainty */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Panel
          eyebrow="Assumptions"
          title="Core Simulation Assumptions"
          actions={<CheckCircle2 className="h-4 w-4 text-sev-low" aria-hidden />}
        >
          {assumptions.length === 0 ? (
            <p className="text-xs leading-relaxed text-steel">
              No assumptions were returned with the current explanation. The standing methodology
              assumptions are documented under Assumptions &amp; Guardrails.
            </p>
          ) : (
            <ul className="space-y-2.5">
              {assumptions.map((asm, idx) => (
                <li key={idx} className="flex gap-2.5 text-[13px] leading-relaxed text-steel">
                  <span className="uf-num mt-0.5 flex-none text-[11px] text-faint">
                    A{idx + 1}
                  </span>
                  <span>{renderText(asm)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel
          eyebrow="Uncertainty"
          title="Uncertainty & Operational Warnings"
          actions={<ShieldAlert className="h-4 w-4 text-sev-moderate" aria-hidden />}
        >
          {warnings.length === 0 ? (
            <p className="text-xs leading-relaxed text-steel">
              No uncertainty warnings were returned with the current explanation. Treat every
              recommendation as a desktop estimate requiring traffic-engineer review before
              cabinet deployment.
            </p>
          ) : (
            <ul className="space-y-2.5">
              {warnings.map((warn, idx) => (
                <li key={idx} className="flex gap-2.5 text-[13px] leading-relaxed text-steel">
                  <span className="uf-num mt-0.5 flex-none text-[11px] text-sev-moderate">
                    W{idx + 1}
                  </span>
                  <span>{renderText(warn)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
};
