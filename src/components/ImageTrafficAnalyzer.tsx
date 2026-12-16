import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Play, RotateCcw, ScanSearch, Trash2, Upload } from 'lucide-react';
import type { DirectionKey, ImageAnalysisResponse } from '../types';
import { SAMPLE_PHOTOS } from '../data/sampleImages';
import {
  allocateWebsterGreens,
  densityFromDetections,
  type DensityBreakdown,
  type Detection,
} from '../ml/detection';
import { detectVehicles, loadDetector, type DetectionRun } from '../ml/yoloDetector';
import { persistDetectionRun } from '../api/client';
import { apiFetch } from '../api/auth';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  Panel,
  ProvenanceTag,
  SeverityChip,
  severityFromCongestion,
} from './ui';

/**
 * Computer-vision inspection workspace (commercial design system).
 * Left: approach viewports with detection overlay. Right rail:
 * detector controls + engineering readout. Counts are observed from
 * the uploaded image; density/green are model estimates; the Gemini
 * opinion is AI-generated and never feeds the timing calculation.
 */

const DIRECTIONS: { key: DirectionKey; label: string; bearing: string }[] = [
  { key: 'north', label: 'North approach', bearing: 'N' },
  { key: 'south', label: 'South approach', bearing: 'S' },
  { key: 'east', label: 'East approach', bearing: 'E' },
  { key: 'west', label: 'West approach', bearing: 'W' },
];

const CLASS_COLOURS: Record<string, string> = {
  car: '#e9a13b',
  motorcycle: '#6b93c4',
  bus: '#e07b39',
  truck: '#e5484d',
  bicycle: '#3d9d74',
};

interface ApproachResult {
  run: DetectionRun;
  breakdown: DensityBreakdown;
}

interface EvalRow {
  sampleId: string;
  label: string;
  counts: Record<string, number>;
  total: number;
  inferenceMs: number;
  provider: string;
  error?: string;
}

const DetectionCanvas: React.FC<{
  src: string;
  detections: Detection[];
  label: string;
}> = ({ src, detections, label }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const maxW = 960;
      const scale = Math.min(1, maxW / img.naturalWidth);
      canvas.width = Math.round(img.naturalWidth * scale);
      canvas.height = Math.round(img.naturalHeight * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      ctx.lineWidth = Math.max(2, canvas.width / 400);
      ctx.font = `600 ${Math.max(11, canvas.width / 55)}px ui-monospace, monospace`;
      for (const d of detections) {
        const colour = CLASS_COLOURS[d.className] ?? '#ffffff';
        const x = d.x1 * scale;
        const y = d.y1 * scale;
        const w = (d.x2 - d.x1) * scale;
        const h = (d.y2 - d.y1) * scale;
        ctx.strokeStyle = colour;
        ctx.strokeRect(x, y, w, h);
        const text = `${d.className} ${d.confidence.toFixed(2)}`;
        const textW = ctx.measureText(text).width + 8;
        const textH = Math.max(16, canvas.width / 45);
        ctx.fillStyle = colour;
        ctx.fillRect(x, Math.max(0, y - textH), textW, textH);
        ctx.fillStyle = '#0b0e13';
        ctx.fillText(text, x + 4, Math.max(0, y - textH) + textH - 4);
      }
    };
    img.src = src;
  }, [src, detections]);

  const classCounts: Record<string, number> = {};
  for (const d of detections) classCounts[d.className] = (classCounts[d.className] ?? 0) + 1;
  const summary =
    detections.length === 0
      ? `${label}: no vehicles detected above threshold`
      : `${label}: ${detections.length} vehicles detected (${Object.entries(classCounts)
          .map(([k, v]) => `${v} ${k}`)
          .join(', ')})`;

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={summary}
      className="absolute inset-0 h-full w-full bg-graphite-950 object-contain"
    />
  );
};

export const ImageTrafficAnalyzer: React.FC<{
  onAnalysisComplete?: (results: ImageAnalysisResponse) => void;
}> = ({ onAnalysisComplete }) => {
  const [images, setImages] = useState<Record<DirectionKey, string | null>>({
    north: null, south: null, east: null, west: null,
  });
  const [imageNames, setImageNames] = useState<Record<DirectionKey, string>>({
    north: '', south: '', east: '', west: '',
  });
  const [lanes, setLanes] = useState<Record<DirectionKey, number>>({
    north: 3, south: 3, east: 3, west: 3,
  });
  const [confidence, setConfidence] = useState(0.35);
  const [modelState, setModelState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [modelProvider, setModelProvider] = useState<string>('');
  const [modelError, setModelError] = useState<string>('');
  const [analyzing, setAnalyzing] = useState<DirectionKey | 'eval' | null>(null);
  const [results, setResults] = useState<Partial<Record<DirectionKey, ApproachResult>>>({});
  const [persistNote, setPersistNote] = useState('');
  const [runError, setRunError] = useState<string>('');
  const [evalRows, setEvalRows] = useState<EvalRow[]>([]);
  const [geminiState, setGeminiState] = useState<'idle' | 'loading' | 'done' | 'unavailable'>('idle');
  const [geminiEstimates, setGeminiEstimates] = useState<Record<string, number>>({});
  const [geminiMessage, setGeminiMessage] = useState('');

  const initModel = useCallback(() => {
    setModelState('loading');
    setModelError('');
    loadDetector()
      .then(({ provider }) => {
        setModelProvider(provider);
        setModelState('ready');
      })
      .catch((err: Error) => {
        setModelState('error');
        setModelError(err.message);
      });
  }, []);

  useEffect(() => {
    initModel();
  }, [initModel]);

  const uploadedCount = DIRECTIONS.filter((d) => images[d.key]).length;

  const handleFile = (key: DirectionKey, file?: File) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setRunError(`${file.name} is not an image file.`);
      return;
    }
    const reader = new FileReader();
    reader.onload = (e) => {
      setImages((prev) => ({ ...prev, [key]: e.target?.result as string }));
      setImageNames((prev) => ({ ...prev, [key]: file.name }));
      setResults((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    };
    reader.readAsDataURL(file);
  };

  const loadSampleSet = () => {
    // First four bundled photos, one per approach. They are different
    // locations; the banner below says so in plain language.
    const picks = SAMPLE_PHOTOS.slice(0, 4);
    const nextImages = { ...images };
    const nextNames = { ...imageNames };
    DIRECTIONS.forEach((d, i) => {
      nextImages[d.key] = picks[i].src;
      nextNames[d.key] = picks[i].label;
    });
    setImages(nextImages);
    setImageNames(nextNames);
    setResults({});
    setGeminiState('idle');
  };

  const analyze = async () => {
    setRunError('');
    const next: Partial<Record<DirectionKey, ApproachResult>> = {};
    try {
      for (const d of DIRECTIONS) {
        const src = images[d.key];
        if (!src) continue;
        setAnalyzing(d.key);
        const run = await detectVehicles(src, confidence);
        next[d.key] = { run, breakdown: densityFromDetections(run.detections, lanes[d.key]) };
        setResults({ ...next });
      }
      if (Object.keys(next).length === 0) {
        setRunError('Upload at least one approach image first. No image, no measurement.');
        return;
      }
      const payload: ImageAnalysisResponse = { timestamp: new Date().toISOString() };
      for (const d of DIRECTIONS) {
        const r = next[d.key];
        if (r) {
          payload[d.key] = {
            greenTime: r.breakdown.greenTimeSec,
            congestionLevel: r.breakdown.congestionLevel,
            density: r.breakdown.density,
            vehicleCount: r.breakdown.totalVehicles,
          };
        }
      }
      onAnalysisComplete?.(payload);
      // Persist measured runs (Phase 2). Failure is reported, not hidden:
      // without Postgres the API 503s and results live only in this tab.
      const outcomes = await Promise.all(
        DIRECTIONS.filter((d) => next[d.key]).map((d) => {
          const r = next[d.key]!;
          return persistDetectionRun({
            approach: d.key,
            executionProvider: r.run.executionProvider === 'webgpu' ? 'webgpu' : 'wasm',
            confidenceThreshold: confidence,
            lanes: lanes[d.key],
            counts: r.breakdown.counts,
            totalVehicles: r.breakdown.totalVehicles,
            pce: r.breakdown.pce,
            density: r.breakdown.density,
            greenTimeSec: r.breakdown.greenTimeSec,
            inferenceMs: r.run.inferenceMs,
            imageName: imageNames[d.key],
          });
        }),
      );
      const saved = outcomes.filter(Boolean).length;
      setPersistNote(
        saved === outcomes.length
          ? `${saved} detection run(s) saved to database.`
          : 'Detection runs NOT saved — database unavailable (results are in this tab only).',
      );
    } catch (err) {
      // No fallback numbers. If detection fails, the operator sees why.
      setRunError(err instanceof Error ? err.message : String(err));
    } finally {
      setAnalyzing(null);
    }
  };

  const runEvaluation = async () => {
    setAnalyzing('eval');
    setEvalRows([]);
    const rows: EvalRow[] = [];
    for (const sample of SAMPLE_PHOTOS) {
      try {
        const run = await detectVehicles(sample.src, confidence);
        const counts: Record<string, number> = {};
        for (const d of run.detections) counts[d.className] = (counts[d.className] ?? 0) + 1;
        rows.push({
          sampleId: sample.id,
          label: sample.label,
          counts,
          total: run.detections.length,
          inferenceMs: run.inferenceMs,
          provider: run.executionProvider,
        });
      } catch (err) {
        rows.push({
          sampleId: sample.id,
          label: sample.label,
          counts: {},
          total: 0,
          inferenceMs: 0,
          provider: modelProvider,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      setEvalRows([...rows]);
    }
    setAnalyzing(null);
  };

  const askGemini = async () => {
    setGeminiState('loading');
    setGeminiMessage('');
    try {
      const res = await apiFetch('/api/v1/ai/vision-estimate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          northImage: images.north, southImage: images.south,
          eastImage: images.east, westImage: images.west,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setGeminiState('unavailable');
        setGeminiMessage(data?.error?.message ?? `Request failed (${res.status})`);
        return;
      }
      setGeminiEstimates(data.estimates ?? {});
      setGeminiState('done');
    } catch (err) {
      setGeminiState('unavailable');
      setGeminiMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const websterGreens = useMemo(
    () =>
      allocateWebsterGreens(
        DIRECTIONS.map((d) => results[d.key]?.breakdown.density ?? null),
      ),
    [results],
  );

  const hasResults = Object.keys(results).length > 0;

  const approachStatus = (key: DirectionKey): { label: string; cls: string } => {
    if (analyzing === key) return { label: 'Detecting', cls: 'uf-sev-moderate' };
    if (results[key]) return { label: 'Measured', cls: 'uf-sev-low' };
    if (images[key]) return { label: 'Image loaded', cls: 'uf-sev-info' };
    return { label: 'No image', cls: 'uf-sev-neutral' };
  };

  return (
    <div className="uf-page">
      <PageHeader
        eyebrow="Computer vision · Inspection workspace"
        title="Vehicle detection & signal timing"
        description={`YOLO11n runs in your browser (ONNX, ${modelProvider || '…'}). Counts are observed from the uploaded image; density and green time are model estimates computed by the formula shown under every result. Nothing is invented when detection fails.`}
        provenance="observed"
        provenanceLabel="Counts observed · density estimated"
        actions={
          <>
            <span className="uf-chip uf-sev-neutral" role="status" aria-live="polite">
              <span
                className={`uf-live-dot${modelState === 'error' ? ' red' : modelState === 'loading' ? ' amber' : ''}`}
                aria-hidden
              />
              {modelState === 'loading' && 'Model loading (10.7 MB)'}
              {modelState === 'ready' && `Model ready · ${modelProvider}`}
              {modelState === 'error' && 'Model failed to load'}
            </span>
            <button type="button" onClick={loadSampleSet} className="uf-btn">
              <Camera className="h-3.5 w-3.5" aria-hidden /> Load sample photos
            </button>
            <button
              type="button"
              onClick={analyze}
              disabled={modelState !== 'ready' || analyzing !== null || uploadedCount === 0}
              className="uf-btn uf-btn-primary"
            >
              {analyzing && analyzing !== 'eval' ? (
                <span className="uf-spinner" aria-hidden />
              ) : (
                <Play className="h-3.5 w-3.5" aria-hidden />
              )}
              {analyzing && analyzing !== 'eval' ? `Detecting ${analyzing}…` : 'Run detection'}
            </button>
          </>
        }
      />

      {modelState === 'error' && (
        <div className="mb-5">
          <ErrorState
            title="Detector model failed to load"
            detail={modelError}
            action={
              <button type="button" onClick={initModel} className="uf-btn flex-none">
                <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Retry
              </button>
            }
          />
        </div>
      )}
      {runError && (
        <div className="mb-5">
          <ErrorState title="Detection run failed" detail={runError} />
        </div>
      )}
      {persistNote && (
        <p className="uf-num mb-5 text-xs text-steel" role="status">
          {persistNote}
        </p>
      )}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_384px]">
        {/* -------- Left: inspection viewports -------- */}
        <Panel
          eyebrow="Approach viewports"
          title="Inspection images"
          pad={false}
          actions={
            <span className="uf-num text-xs text-steel">
              {uploadedCount}/4 loaded · samples are 4 different locations, for detector
              evaluation — not one junction
            </span>
          }
        >
          <div className="grid md:grid-cols-2">
            {DIRECTIONS.map((d, idx) => {
              const result = results[d.key];
              const src = images[d.key];
              const status = approachStatus(d.key);
              return (
                <section
                  key={d.key}
                  aria-label={d.label}
                  className={`border-line-soft ${idx < 2 ? 'border-b' : ''} ${idx % 2 === 0 ? 'md:border-r' : ''} ${idx === 2 ? 'border-b md:border-b-0' : ''}`}
                >
                  <div className="flex flex-wrap items-center gap-2.5 px-4 py-3">
                    <span className="uf-chip uf-sev-neutral" aria-hidden>
                      {d.bearing}
                    </span>
                    <h3 className="text-[13px] font-semibold text-paper">{d.label}</h3>
                    <span className={`uf-chip ${status.cls}`}>
                      <span className="dot" aria-hidden />
                      {status.label}
                    </span>
                    <label className="ml-auto flex items-center gap-1.5 text-xs text-steel">
                      Lanes
                      <select
                        value={lanes[d.key]}
                        onChange={(e) =>
                          setLanes((p) => ({ ...p, [d.key]: Number(e.target.value) }))
                        }
                        className="uf-select px-1.5 py-1 text-xs"
                        aria-label={`${d.label} lane count`}
                      >
                        {[1, 2, 3, 4, 5, 6].map((n) => (
                          <option key={n} value={n}>
                            {n}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <div className="relative aspect-video max-h-80 w-full overflow-hidden bg-graphite-950">
                    {src ? (
                      <>
                        {result ? (
                          <DetectionCanvas
                            src={src}
                            detections={result.run.detections}
                            label={d.label}
                          />
                        ) : (
                          <img
                            src={src}
                            alt={`${d.label} uploaded traffic photo`}
                            className="absolute inset-0 h-full w-full object-cover"
                          />
                        )}
                        {analyzing === d.key && (
                          <div
                            className="absolute inset-0 flex items-center justify-center gap-3 bg-black/60"
                            role="status"
                            aria-label={`Detecting vehicles on ${d.label}`}
                          >
                            <span className="uf-spinner" aria-hidden />
                            <span className="uf-num text-xs text-paper">Running inference…</span>
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setImages((p) => ({ ...p, [d.key]: null }));
                            setResults((p) => {
                              const n = { ...p };
                              delete n[d.key];
                              return n;
                            });
                          }}
                          className="uf-btn absolute right-2 top-2 px-2 py-1 text-[11px]"
                          aria-label={`Remove ${d.label} image`}
                        >
                          <Trash2 className="h-3 w-3" aria-hidden /> Clear
                        </button>
                      </>
                    ) : (
                      <label
                        htmlFor={`upload-${d.key}`}
                        className="flex h-full w-full cursor-pointer flex-col items-center justify-center gap-2 border-t border-dashed border-line text-steel hover:text-signal"
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                          e.preventDefault();
                          handleFile(d.key, e.dataTransfer.files?.[0]);
                        }}
                      >
                        <Upload className="h-6 w-6" aria-hidden />
                        <span className="uf-num text-xs uppercase tracking-wide">
                          Drop photo or click to upload
                        </span>
                        <span className="text-[11px] text-faint">
                          Real traffic photo, approach view works best
                        </span>
                      </label>
                    )}
                  </div>
                  <input
                    id={`upload-${d.key}`}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => handleFile(d.key, e.target.files?.[0])}
                  />

                  <div className="space-y-1.5 px-4 py-3 text-xs leading-relaxed text-steel">
                    {imageNames[d.key] && (
                      <div className="uf-num truncate text-[11px] text-faint" title={imageNames[d.key]}>
                        {imageNames[d.key]}
                      </div>
                    )}
                    {result ? (
                      <>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span className="uf-num text-sm font-semibold text-paper">
                            {result.breakdown.totalVehicles} vehicles
                          </span>
                          <ProvenanceTag kind="observed" label="Observed count" />
                          {Object.entries(result.breakdown.counts).map(([k, v]) => (
                            <span key={k} className="uf-num inline-flex items-center gap-1.5">
                              <span
                                className="inline-block h-2 w-2 flex-none"
                                style={{ background: CLASS_COLOURS[k] ?? '#e8ebef' }}
                                aria-hidden
                              />
                              {v} {k}
                            </span>
                          ))}
                          {Object.keys(result.breakdown.counts).length === 0 && (
                            <span>none above threshold</span>
                          )}
                        </div>
                        <p className="uf-inset uf-num break-words px-2.5 py-2 text-[11px] leading-relaxed text-steel">
                          {result.breakdown.formula}
                        </p>
                        <p className="uf-num text-[11px] text-faint">
                          inference {result.run.inferenceMs} ms · {result.run.executionProvider} ·{' '}
                          {result.run.imageWidth}×{result.run.imageHeight}
                        </p>
                      </>
                    ) : (
                      <p className="text-faint">No measurement yet for this approach.</p>
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        </Panel>

        {/* -------- Right rail: controls + engineering readout -------- */}
        <div className="space-y-5 xl:sticky xl:top-5">
          <Panel eyebrow="Detector controls" title="Inference settings">
            <div className="space-y-4">
              <div>
                <label
                  htmlFor="confidence-threshold"
                  className="flex items-center justify-between text-xs text-steel"
                >
                  <span>Confidence threshold</span>
                  <span className="uf-num font-semibold text-paper">≥ {confidence.toFixed(2)}</span>
                </label>
                <input
                  id="confidence-threshold"
                  type="range"
                  min={0.1}
                  max={0.8}
                  step={0.05}
                  value={confidence}
                  onChange={(e) => setConfidence(Number(e.target.value))}
                  className="mt-2 w-full accent-signal"
                  aria-label="Detection confidence threshold"
                />
                <div className="uf-num flex justify-between text-[10px] text-faint">
                  <span>0.10 · more recall</span>
                  <span>0.80 · more precision</span>
                </div>
              </div>
              <dl className="space-y-1.5 border-t border-line-soft pt-3 text-xs">
                <div className="flex justify-between">
                  <dt className="text-steel">Model</dt>
                  <dd className="uf-num text-paper">YOLO11n · ONNX (in-browser)</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-steel">Execution provider</dt>
                  <dd className="uf-num text-paper">{modelProvider || '—'}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-steel">Approaches loaded</dt>
                  <dd className="uf-num text-paper">{uploadedCount} / 4</dd>
                </div>
                {DIRECTIONS.filter((d) => results[d.key]).map((d) => (
                  <div key={d.key} className="flex justify-between">
                    <dt className="text-steel">{d.label} inference</dt>
                    <dd className="uf-num text-paper">{results[d.key]!.run.inferenceMs} ms</dd>
                  </div>
                ))}
              </dl>
              <button
                type="button"
                onClick={analyze}
                disabled={modelState !== 'ready' || analyzing !== null || uploadedCount === 0}
                className="uf-btn uf-btn-primary w-full justify-center"
              >
                {analyzing && analyzing !== 'eval' ? (
                  <span className="uf-spinner" aria-hidden />
                ) : (
                  <Play className="h-3.5 w-3.5" aria-hidden />
                )}
                {analyzing && analyzing !== 'eval'
                  ? `Detecting ${analyzing}…`
                  : 'Run detection'}
              </button>
            </div>
          </Panel>

          <Panel
            eyebrow="Engineering readout"
            title="Detection results"
            pad={false}
            actions={<ProvenanceTag kind="estimated" label="Density / green estimated" />}
          >
            {analyzing && analyzing !== 'eval' && !hasResults ? (
              <LoadingState label={`Detecting ${analyzing} approach`} />
            ) : !hasResults ? (
              <EmptyState
                title="No detection run yet"
                detail="Upload at least one approach image (or load the bundled samples), then run detection. Counts, density arithmetic and green-time results will appear here."
              />
            ) : (
              <div>
                {DIRECTIONS.map((d, i) => {
                  const r = results[d.key];
                  return (
                    <div
                      key={d.key}
                      className={`px-5 py-4 ${i > 0 ? 'border-t border-line-soft' : ''}`}
                    >
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="uf-chip uf-sev-neutral" aria-hidden>
                          {d.bearing}
                        </span>
                        <h4 className="text-[13px] font-semibold text-paper">{d.label}</h4>
                        {r ? (
                          <SeverityChip
                            severity={severityFromCongestion(r.breakdown.congestionLevel)}
                            label={r.breakdown.congestionLevel}
                          />
                        ) : (
                          <span className="uf-num text-[11px] text-faint">not measured</span>
                        )}
                      </div>
                      {r && (
                        <>
                          <table className="uf-table mt-2" aria-label={`${d.label} per-class counts`}>
                            <thead>
                              <tr>
                                <th scope="col">Class</th>
                                <th scope="col" className="num">Count</th>
                              </tr>
                            </thead>
                            <tbody>
                              {Object.entries(r.breakdown.counts).map(([k, v]) => (
                                <tr key={k}>
                                  <td>
                                    <span
                                      className="mr-2 inline-block h-2 w-2"
                                      style={{ background: CLASS_COLOURS[k] ?? '#e8ebef' }}
                                      aria-hidden
                                    />
                                    {k}
                                  </td>
                                  <td className="num">{v}</td>
                                </tr>
                              ))}
                              <tr>
                                <td className="font-medium">Total vehicles (observed)</td>
                                <td className="num font-semibold text-paper">
                                  {r.breakdown.totalVehicles}
                                </td>
                              </tr>
                              <tr>
                                <td>Passenger-car equivalents</td>
                                <td className="num">{r.breakdown.pce}</td>
                              </tr>
                            </tbody>
                          </table>
                          <div className="mt-3">
                            <div className="flex items-baseline justify-between text-xs text-steel">
                              <span>Density (occupancy estimate)</span>
                              <span className="uf-num font-semibold text-paper">
                                {r.breakdown.density.toFixed(3)}
                              </span>
                            </div>
                            <div
                              className="mt-1.5 h-1.5 w-full bg-graphite-950"
                              role="img"
                              aria-label={`${d.label} density ${r.breakdown.density.toFixed(3)} of 1`}
                            >
                              <div
                                className="h-full bg-signal"
                                style={{ width: `${Math.round(r.breakdown.density * 100)}%` }}
                              />
                            </div>
                            <p className="uf-num mt-2 break-words text-[11px] leading-relaxed text-faint">
                              {r.breakdown.formula}
                            </p>
                          </div>
                          <dl className="mt-3 grid grid-cols-2 gap-3 border-t border-line-soft pt-3">
                            <div>
                              <dt className="uf-eyebrow">Linear green</dt>
                              <dd className="uf-kpi mt-1 text-[20px]">
                                {r.breakdown.greenTimeSec}
                                <span className="ml-1 text-xs text-faint">s</span>
                              </dd>
                            </div>
                            <div>
                              <dt className="uf-eyebrow">Webster green</dt>
                              <dd className="uf-kpi mt-1 text-[20px] text-signal">
                                {websterGreens[i] !== null ? websterGreens[i] : '—'}
                                {websterGreens[i] !== null && (
                                  <span className="ml-1 text-xs text-faint">s</span>
                                )}
                              </dd>
                            </div>
                          </dl>
                          <p className="uf-num mt-2 text-[11px] text-faint">
                            inference {r.run.inferenceMs} ms · {r.run.executionProvider}
                          </p>
                        </>
                      )}
                    </div>
                  );
                })}
                <p className="border-t border-line-soft px-5 py-3 text-[11px] leading-relaxed text-steel">
                  Linear: green = 10 + density × 50 (10–60 s, per approach, ignores the other
                  approaches). Webster: 104 s of green (120 s cycle − 16 s lost time) split
                  proportionally to density, clamped 15–65 s. Webster is the defensible one when
                  all four approaches are measured; linear is kept for comparison with the
                  original design.
                </p>
              </div>
            )}
          </Panel>

          {hasResults && (
            <Panel
              eyebrow="Secondary opinion"
              title="AI vision estimate"
              actions={<ProvenanceTag kind="ai" />}
            >
              <p className="text-xs leading-relaxed text-steel">
                Optional: a vision LLM guessing density 0–1 per approach. It never feeds the
                timing calculation — the YOLO count above is the measurement.
              </p>
              <button
                type="button"
                onClick={askGemini}
                disabled={geminiState === 'loading' || uploadedCount === 0}
                className="uf-btn mt-3"
              >
                {geminiState === 'loading' ? (
                  <span className="uf-spinner" aria-hidden />
                ) : (
                  <ScanSearch className="h-3.5 w-3.5" aria-hidden />
                )}
                {geminiState === 'loading' ? 'Asking Gemini…' : 'Get AI vision estimate'}
              </button>
              {geminiState === 'done' && (
                <table className="uf-table mt-3" aria-label="AI vision density estimates">
                  <thead>
                    <tr>
                      <th scope="col">Approach</th>
                      <th scope="col" className="num">AI density</th>
                      <th scope="col" className="num">Measured density</th>
                    </tr>
                  </thead>
                  <tbody>
                    {DIRECTIONS.map((d) => (
                      <tr key={d.key}>
                        <td>{d.label}</td>
                        <td className="num">
                          {geminiEstimates[d.key] !== undefined
                            ? geminiEstimates[d.key].toFixed(2)
                            : '—'}
                        </td>
                        <td className="num">
                          {results[d.key] ? results[d.key]!.breakdown.density.toFixed(3) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {geminiState === 'unavailable' && (
                <p className="mt-3 text-xs text-sev-moderate" role="alert">
                  {geminiMessage}
                </p>
              )}
            </Panel>
          )}
        </div>
      </div>

      {/* -------- Evaluation -------- */}
      <Panel
        eyebrow="Detector evaluation"
        title="Bundled sample photos"
        pad={false}
        className="mt-5"
        actions={
          <button
            type="button"
            onClick={runEvaluation}
            disabled={modelState !== 'ready' || analyzing !== null}
            className="uf-btn"
          >
            {analyzing === 'eval' && <span className="uf-spinner" aria-hidden />}
            {analyzing === 'eval' ? 'Running…' : 'Run on 6 samples'}
          </button>
        }
      >
        {evalRows.length > 0 ? (
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Evaluation results">
            <table className="uf-table">
              <caption className="sr-only">
                Detection counts and inference time per bundled sample photo
              </caption>
              <thead>
                <tr>
                  <th scope="col">Sample</th>
                  <th scope="col" className="num">Detected</th>
                  <th scope="col">Breakdown</th>
                  <th scope="col" className="num">Inference</th>
                  <th scope="col">Provider</th>
                </tr>
              </thead>
              <tbody>
                {evalRows.map((row) => (
                  <tr key={row.sampleId}>
                    <td>{row.label}</td>
                    <td className="num">{row.error ? 'error' : row.total}</td>
                    <td>
                      {row.error ??
                        (Object.entries(row.counts)
                          .map(([k, v]) => `${v} ${k}`)
                          .join(' · ') ||
                          'none')}
                    </td>
                    <td className="num">{row.error ? '—' : `${row.inferenceMs} ms`}</td>
                    <td className="uf-num">{row.provider}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="px-5 pt-4 text-xs text-steel">
            No evaluation run yet. Running it detects vehicles in each bundled sample at the
            current confidence threshold and reports counts and inference time per photo.
          </p>
        )}
        <div className="grid gap-6 px-5 py-4 text-xs leading-relaxed text-steel md:grid-cols-2">
          <div>
            <h4 className="uf-eyebrow">Known limits</h4>
            <ul className="mt-2 list-disc space-y-1.5 pl-4">
              <li>COCO has no auto-rickshaw class — autos are missed or misread as car/motorcycle. This is the biggest India-specific gap.</li>
              <li>Night, rain, headlight glare and heavy occlusion drop recall (see the Cyber Towers night sample).</li>
              <li>One still image measures occupancy in frame, not flow rate; a fast-moving empty-looking approach can still carry high volume.</li>
              <li>Density assumes ~60 m of visible approach and 10 PCE/lane at jam spacing. A different camera position needs recalibration.</li>
              <li>YOLO11n is the smallest model: fast in browser, weaker on small/distant vehicles than larger variants.</li>
              <li>In dense, occluded queues the count is a lower bound (Madhapur sample: 7 cars counted, more are visible but overlapping), so density there understates true occupancy. Lowering the confidence slider trades precision for recall.</li>
            </ul>
          </div>
          <div>
            <h4 className="uf-eyebrow">Sample credits</h4>
            <ul className="mt-2 space-y-1.5">
              {SAMPLE_PHOTOS.map((s) => (
                <li key={s.id}>
                  <a
                    href={s.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-steel-blue underline decoration-line underline-offset-2 hover:text-paper"
                  >
                    {s.label}
                  </a>{' '}
                  — {s.credit}, {s.licence}. {s.note}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Panel>
    </div>
  );
};
