import { GoogleGenAI } from '@google/genai';
import { ApiError } from '../middleware/errors';

/**
 * Gemini is a labelled secondary opinion only (Phase 1 decision).
 * Without a key: vision estimate 503s, explain returns a local
 * template whose numbers are derived from supplied simulation
 * results — never invented.
 */
export class AiService {
  constructor(private apiKey: string | undefined) {}

  get configured(): boolean {
    return Boolean(this.apiKey && this.apiKey !== 'MY_GEMINI_API_KEY');
  }

  async visionEstimate(images: Partial<Record<'north' | 'south' | 'east' | 'west', string>>) {
    if (!this.configured) {
      throw new ApiError(
        503,
        'AI_NOT_CONFIGURED',
        'AI vision estimate is not configured (no GEMINI_API_KEY on the server). ' +
          'The YOLO vehicle count is the measurement; this optional opinion is unavailable.',
      );
    }
    const directions = (Object.entries(images) as Array<[string, string | undefined]>)
      .filter(([, data]) => typeof data === 'string' && data.startsWith('data:image/'))
      .map(([key, data]) => ({ key, data: data as string }));
    if (directions.length === 0) {
      throw new ApiError(400, 'NO_IMAGES', 'No approach images supplied (expected data URLs).');
    }
    try {
      const ai = new GoogleGenAI({ apiKey: this.apiKey });
      const estimates: Record<string, number> = {};
      await Promise.all(
        directions.map(async (dir) => {
          const [meta, base64Data] = dir.data.split(',');
          const mimeType = meta.match(/:(.*?);/)?.[1] ?? 'image/jpeg';
          const response = await ai.models.generateContent({
            model: 'gemini-2.5-flash',
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text:
                      `Estimate traffic density on this road approach (${dir.key}) ` +
                      'as a float from 0.0 (empty) to 1.0 (gridlock). ' +
                      'Return ONLY JSON: { "density": <float> }',
                  },
                  { inlineData: { mimeType, data: base64Data } },
                ],
              },
            ],
          });
          const parsed = JSON.parse((response.text || '').replace(/```json|```/g, '').trim());
          if (typeof parsed.density === 'number' && Number.isFinite(parsed.density)) {
            estimates[dir.key] = Math.max(0, Math.min(1, parsed.density));
          }
        }),
      );
      return { source: 'gemini_vision_estimate', estimates };
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw new ApiError(
        502,
        'AI_UPSTREAM_FAILED',
        'Gemini vision estimate failed. The YOLO measurement is unaffected.',
      );
    }
  }

  async explain(recommendations: any[], simResults: any[]) {
    if (!this.configured) {
      const sims = Array.isArray(simResults) ? simResults : [];
      const avg = sims.length
        ? sims.reduce((a: number, r: any) => a + (r.delay_change_pct || 0), 0) / sims.length
        : null;
      return {
        source: 'local_engine',
        executive_summary:
          avg === null
            ? 'Local template summary (no Gemini key configured): Webster-optimized green allocation was computed from the current dataset. No simulation results were supplied, so no delay change is claimed.'
            : `Local template summary (no Gemini key configured): across ${sims.length} simulated junction(s), Webster-optimized splits change average modelled delay by ${avg.toFixed(1)}% versus equal splits. This is a simulation estimate on the current dataset, not a field measurement.`,
        recommendation_rationales: (recommendations || []).map((rec: any) => ({
          intersection_id: rec.intersection_id,
          intersection_name: rec.intersection_name,
          explanation: `At ${rec.intersection_name}, peak demand exceeds current split capacity. Reallocating green time to the ${rec.critical_movement} movement optimizes volume-to-capacity balance and minimizes queuing.`,
          technician_note: `Set controller profile to Pattern #3. N:${rec.recommended_timing?.north_green}s, S:${rec.recommended_timing?.south_green}s, E:${rec.recommended_timing?.east_green}s, W:${rec.recommended_timing?.west_green}s.`,
        })),
        assumptions: [
          'Historical traffic counts (vehicles/min) represent recurrent demand.',
          'Saturation flow rate is estimated at 28 vehicles/min/lane.',
          'Simulation uses simplified queue accumulation models.',
        ],
        uncertainty_warnings: [
          'Field conditions such as weather or severe accidents increase variance.',
          'Results are simulation estimates and do not guarantee real-world performance.',
        ],
      };
    }
    try {
      const ai = new GoogleGenAI({ apiKey: this.apiKey });
      const prompt = `You are a Senior Traffic Systems Operations Engineer for Hyderabad Metropolitan Development Authority.
Analyze the following traffic signal optimization results:
Recommendations: ${JSON.stringify(recommendations || []).substring(0, 1500)}
Simulation Results: ${JSON.stringify(simResults || []).substring(0, 1500)}

Generate a JSON response with:
1. "executive_summary": concise executive summary (2-3 sentences) on peak congestion and optimization benefits.
2. "recommendation_rationales": array of objects with "intersection_id", "intersection_name", "explanation" (clear rationale for timing change), and "technician_note" (precise signal cabinet timing configuration).
3. "assumptions": array of key mathematical/simulation assumptions.
4. "uncertainty_warnings": array of warnings regarding synthetic inputs or field variance.

Return ONLY valid JSON.`;
      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: prompt,
      });
      const parsed = JSON.parse((response.text || '').replace(/```json/g, '').replace(/```/g, '').trim());
      const safeStr = (v: any): string => {
        if (v == null) return '';
        if (typeof v === 'string') return v;
        if (typeof v === 'object') {
          if (v.north_green !== undefined || v.total_cycle_sec !== undefined) {
            return `N:${v.north_green || 0}s, S:${v.south_green || 0}s, E:${v.east_green || 0}s, W:${v.west_green || 0}s (Cycle: ${v.total_cycle_sec || 120}s)`;
          }
          return JSON.stringify(v);
        }
        return String(v);
      };
      return {
        source: 'gemini_ai',
        executive_summary: safeStr(parsed.executive_summary),
        recommendation_rationales: Array.isArray(parsed.recommendation_rationales)
          ? parsed.recommendation_rationales.map((item: any) => ({
              intersection_id: safeStr(item?.intersection_id),
              intersection_name: safeStr(item?.intersection_name),
              explanation: safeStr(item?.explanation || item?.rationale),
              technician_note: safeStr(item?.technician_note || item?.note),
            }))
          : [],
        assumptions: Array.isArray(parsed.assumptions) ? parsed.assumptions.map(safeStr) : [],
        uncertainty_warnings: Array.isArray(parsed.uncertainty_warnings)
          ? parsed.uncertainty_warnings.map(safeStr)
          : [],
      };
    } catch {
      throw new ApiError(502, 'AI_UPSTREAM_FAILED', 'Failed to generate AI explanation via API.');
    }
  }
}
