import React, { useState } from 'react';
import Papa from 'papaparse';
import { TrafficRecord } from '../types';
import { validateTrafficDataset, DataValidationResult } from '../utils/trafficAnalytics';
import {
  processTrafficImageDataset,
  createSample24HourDatasetZip,
  ProcessingStepProgress,
} from '../utils/imageDatasetProcessor';
import {
  FileArchive,
  CheckCircle,
  AlertTriangle,
  RefreshCw,
  FileText,
  Download,
  Layers,
  Clock,
  Compass,
  CheckCircle2,
} from 'lucide-react';
import {
  PageHeader,
  Panel,
  Stat,
  SeverityChip,
  ProvenanceTag,
  ConfirmDialog,
  fmtInt,
} from './ui';

interface DataUploadProps {
  onDataLoaded: (records: TrafficRecord[], csvText: string) => void;
  onResetDemo: () => void;
  currentRecordCount: number;
}

export const DataUpload: React.FC<DataUploadProps> = ({
  onDataLoaded,
  onResetDemo,
  currentRecordCount,
}) => {
  const [dragActive, setDragActive] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [processingProgress, setProcessingProgress] = useState<ProcessingStepProgress | null>(null);
  const [validationResult, setValidationResult] = useState<DataValidationResult | null>(null);
  const [previewData, setPreviewData] = useState<TrafficRecord[]>([]);
  const [datasetStats, setDatasetStats] = useState<{
    imageCount: number;
    metadataCount: number;
    recordCount: number;
  } | null>(null);
  const [isDownloadingSample, setIsDownloadingSample] = useState(false);
  const [showResetConfirm, setShowResetConfirm] = useState(false);

  const handleProcessImageDatasetFile = async (file: File) => {
    setIsProcessing(true);
    setUploadStatus(null);
    setValidationResult(null);

    try {
      if (file.name.endsWith('.csv') || file.name.endsWith('.txt')) {
        // Fallback for CSV files
        const reader = new FileReader();
        reader.onload = (e) => {
          const text = e.target?.result as string;
          processLegacyCSV(text);
          setIsProcessing(false);
        };
        reader.readAsText(file);
        return;
      }

      // Process 24-Hour Image Dataset ZIP
      const result = await processTrafficImageDataset(file, (progress) => {
        setProcessingProgress(progress);
      });

      const val = validateTrafficDataset(result.records);
      setValidationResult(val);
      setPreviewData(result.records.slice(0, 12));
      setDatasetStats({
        imageCount: result.imageCount,
        metadataCount: result.metadataCount,
        recordCount: result.records.length,
      });

      onDataLoaded(result.records, result.csvOutput);
      setUploadStatus(
        `Successfully processed 24-Hour Image Dataset! ${result.records.length} time-series traffic records generated across intersections & directions.`
      );
    } catch (err: any) {
      console.error('Error processing image dataset:', err);
      setUploadStatus(`Dataset Processing Error: ${err?.message || 'Failed to extract and process images'}`);
    } finally {
      setIsProcessing(false);
    }
  };

  const processLegacyCSV = (csvText: string) => {
    Papa.parse(csvText, {
      header: true,
      skipEmptyLines: true,
      dynamicTyping: true,
      complete: (results) => {
        const rawData = results.data as any[];
        const val = validateTrafficDataset(rawData);
        setValidationResult(val);

        if (val.isValid) {
          const parsedRecords: TrafficRecord[] = rawData.map((r: any) => ({
            timestamp: String(r.timestamp || '08:00'),
            intersection_id: String(r.intersection_id || 'HYD-INT-01'),
            intersection_name: r.intersection_name || String(r.intersection_id || 'Intersection'),
            approach: String(r.approach || 'North'),
            road_name: r.road_name || `${r.approach} Road`,
            vehicles_per_minute: Math.max(0, Number(r.vehicles_per_minute || 0)),
            lanes: Math.max(1, Number(r.lanes || 2)),
            speed_limit: Number(r.speed_limit || 50),
            left_turn_ratio: Number(r.left_turn_ratio || 0.2),
            straight_ratio: Number(r.straight_ratio || 0.6),
            right_turn_ratio: Number(r.right_turn_ratio || 0.2),
            incident: String(r.incident || 'None'),
          }));

          setPreviewData(parsedRecords.slice(0, 10));
          onDataLoaded(parsedRecords, csvText);
          setUploadStatus('Data successfully loaded and validated!');
        } else {
          setUploadStatus('Validation failed. Please review errors below.');
        }
      },
      error: (err) => {
        setUploadStatus(`Error parsing data: ${err.message}`);
      },
    });
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      handleProcessImageDatasetFile(file);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(true);
  };

  const handleDragLeave = () => {
    setDragActive(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      handleProcessImageDatasetFile(file);
    }
  };

  const handleDownloadSampleZip = async () => {
    setIsDownloadingSample(true);
    try {
      const blob = await createSample24HourDatasetZip();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'traffic_24h_dataset.zip';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Failed to generate sample zip:', err);
    } finally {
      setIsDownloadingSample(false);
    }
  };

  const statusIsSuccess = Boolean(validationResult?.isValid);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Structured data management"
        title="24-Hour Traffic Image Dataset Processing & Analytics"
        description="Upload a 24-hour traffic image dataset (ZIP archive containing multi-temporal road camera images and metadata). Our AI vehicle detection pipeline automatically detects vehicles (cars, motorcycles, buses, trucks), extracts flow densities, builds time-series traffic metrics, and feeds all existing analytics and signal timing recommendations."
      />

      {/* Current dataset status */}
      <Panel eyebrow="Dataset status" title="Currently loaded" pad={false}>
        <div className="grid grid-cols-1 divide-y divide-line-soft sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4">
          <div className="px-5 py-4 lg:border-r lg:border-line-soft">
            <Stat
              label="Active records"
              value={fmtInt(currentRecordCount)}
              detail="Observation windows feeding every analytics view"
            />
          </div>
          <div className="px-5 py-4 lg:border-r lg:border-line-soft">
            <Stat
              label="Extracted images"
              value={datasetStats ? fmtInt(datasetStats.imageCount) : '—'}
              detail={
                datasetStats
                  ? `${fmtInt(datasetStats.metadataCount)} metadata rows · ${fmtInt(datasetStats.recordCount)} records generated`
                  : 'No image dataset processed in this session'
              }
            />
          </div>
          <div className="px-5 py-4 lg:border-r lg:border-line-soft">
            <div className="uf-eyebrow">Target city</div>
            <p className="mt-1.5 text-[15px] font-semibold text-paper">Hyderabad Metropolitan</p>
            <p className="mt-1 text-xs leading-relaxed text-steel">
              IT Corridor junctions: Cyber Towers, Gachibowli, Jubilee Hills
            </p>
          </div>
          <div className="px-5 py-4">
            <div className="uf-eyebrow">Benchmark provenance</div>
            <div className="mt-2">
              <ProvenanceTag kind="synthetic" label="Synthetic benchmark" />
            </div>
            <p className="mt-2 text-xs leading-relaxed text-steel">
              The bundled 24-hour benchmark is synthetic demo data. Uploaded counts replace it and
              carry their own provenance.
            </p>
          </div>
        </div>
      </Panel>

      {/* Dataset structure guide */}
      <Panel eyebrow="Expected structure" title="What a complete dataset contains" pad={false}>
        <div className="grid grid-cols-1 divide-y divide-line-soft md:grid-cols-3 md:divide-x md:divide-y-0">
          <div className="flex items-start gap-3 px-5 py-4">
            <Clock className="mt-0.5 h-4 w-4 flex-none text-signal" aria-hidden />
            <div>
              <h4 className="text-[13px] font-semibold text-paper">24-Hour Temporal Coverage</h4>
              <p className="mt-0.5 text-xs leading-relaxed text-steel">
                Images captured across morning peak, afternoon off-peak, and evening rush hours.
              </p>
            </div>
          </div>
          <div className="flex items-start gap-3 px-5 py-4">
            <Compass className="mt-0.5 h-4 w-4 flex-none text-signal" aria-hidden />
            <div>
              <h4 className="text-[13px] font-semibold text-paper">4-Directional &amp; Multi-Junction</h4>
              <p className="mt-0.5 text-xs leading-relaxed text-steel">
                Includes North, South, East, and West approaches across key urban intersections.
              </p>
            </div>
          </div>
          <div className="flex items-start gap-3 px-5 py-4">
            <Layers className="mt-0.5 h-4 w-4 flex-none text-signal" aria-hidden />
            <div>
              <h4 className="text-[13px] font-semibold text-paper">Zero Manual Counting</h4>
              <p className="mt-0.5 text-xs leading-relaxed text-steel">
                AI automatically extracts densities, flow rates, and feeds Webster signal algorithms.
              </p>
            </div>
          </div>
        </div>
      </Panel>

      {/* Upload + dataset tools */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Panel
          className="lg:col-span-2"
          eyebrow="Ingestion"
          title="Upload 24-Hour Traffic Image Dataset (.zip)"
          actions={
            <span className="uf-num text-[11px] text-faint">
              Supported: .zip (images + metadata.csv), .csv
            </span>
          }
        >
          <div
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className={`rounded-md border border-dashed px-6 py-9 text-center transition-colors ${
              dragActive
                ? 'border-signal bg-[rgba(233,161,59,0.06)]'
                : 'border-line bg-graphite-900 hover:border-graphite-700'
            }`}
          >
            <input
              type="file"
              accept=".zip,.csv,.tar,.gz"
              onChange={handleFileUpload}
              className="peer sr-only"
              id="dataset-zip-input"
              disabled={isProcessing}
              aria-label="Choose a 24-hour traffic image dataset ZIP or CSV file to upload"
            />
            <label
              htmlFor="dataset-zip-input"
              className="block cursor-pointer space-y-3 rounded-sm peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-signal"
            >
              <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-md border border-line bg-graphite-750 text-signal">
                {isProcessing ? (
                  <span className="uf-spinner" aria-hidden />
                ) : (
                  <FileArchive className="h-5 w-5" aria-hidden />
                )}
              </span>
              <span className="block">
                <span className="block text-sm font-semibold text-paper">
                  {isProcessing ? (
                    'Processing Dataset in Background...'
                  ) : (
                    <>
                      Drag &amp; Drop 24-Hour Dataset (.zip) here, or{' '}
                      <span className="text-signal underline underline-offset-2">Browse</span>
                    </>
                  )}
                </span>
                <span className="mx-auto mt-1 block max-w-md text-xs leading-relaxed text-steel">
                  Dataset should contain images folder + metadata.csv (timestamp, intersection,
                  direction, filename). A plain .csv of traffic records is also accepted.
                </span>
              </span>
            </label>
          </div>

          {/* Processing progress */}
          {isProcessing && processingProgress && (
            <div className="uf-inset mt-4 px-4 py-3.5" role="status" aria-live="polite">
              <div className="flex items-center justify-between gap-3 text-xs font-medium">
                <span className="flex items-center gap-2 text-paper">
                  <span className="uf-spinner" aria-hidden />
                  {processingProgress.message}
                </span>
                <span className="uf-num text-signal">{processingProgress.progressPct}%</span>
              </div>
              <div
                className="mt-2.5 h-1.5 w-full overflow-hidden rounded-sm bg-graphite-700"
                role="progressbar"
                aria-label="Dataset processing progress"
                aria-valuenow={processingProgress.progressPct}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div
                  className="h-full bg-signal transition-all duration-300"
                  style={{ width: `${processingProgress.progressPct}%` }}
                />
              </div>
              <p className="uf-num mt-2 text-[11px] text-faint">
                Pipeline: Upload → Extract → AI Detect → Density Metrics → Time Series
              </p>
            </div>
          )}

          {uploadStatus && (
            <div
              role={statusIsSuccess ? 'status' : 'alert'}
              className={`mt-4 flex items-start gap-2.5 rounded-md border px-4 py-3 text-xs leading-relaxed ${
                statusIsSuccess
                  ? 'border-[rgba(61,157,116,0.45)] bg-[rgba(61,157,116,0.08)] text-paper'
                  : 'border-[rgba(229,72,77,0.45)] bg-[rgba(229,72,77,0.08)] text-paper'
              }`}
            >
              {statusIsSuccess ? (
                <CheckCircle className="mt-0.5 h-4 w-4 flex-none text-sev-low" aria-hidden />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 flex-none text-sev-critical" aria-hidden />
              )}
              <span>{uploadStatus}</span>
            </div>
          )}
        </Panel>

        {/* Dataset tools & presets */}
        <Panel eyebrow="Dataset tools & presets" title="24-Hour Synthetic Benchmark">
          <div className="flex h-full flex-col">
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-faint" aria-hidden />
              <ProvenanceTag kind="synthetic" />
            </div>
            <p className="mt-3 text-xs leading-relaxed text-steel">
              Generate or load multi-intersection 24-hour traffic image datasets representing
              Hyderabad IT Corridor (Cyber Towers, Gachibowli, Jubilee Hills).
            </p>

            <dl className="uf-inset mt-4 space-y-2 px-3.5 py-3 text-xs">
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-steel">Active Records:</dt>
                <dd className="uf-num font-semibold text-paper">{fmtInt(currentRecordCount)}</dd>
              </div>
              {datasetStats && (
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-steel">Extracted Images:</dt>
                  <dd className="uf-num font-semibold text-paper">
                    {fmtInt(datasetStats.imageCount)}
                  </dd>
                </div>
              )}
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-steel">Target City:</dt>
                <dd className="font-medium text-paper">Hyderabad Metropolitan</dd>
              </div>
            </dl>

            <div className="mt-auto space-y-2 pt-5">
              <button
                type="button"
                onClick={handleDownloadSampleZip}
                disabled={isDownloadingSample}
                className="uf-btn w-full justify-center"
                aria-label="Download sample 24-hour dataset ZIP"
              >
                {isDownloadingSample ? (
                  <span className="uf-spinner" aria-hidden />
                ) : (
                  <Download className="h-4 w-4" aria-hidden />
                )}
                Download Sample 24h Dataset (.zip)
              </button>
              <button
                type="button"
                onClick={() => setShowResetConfirm(true)}
                className="uf-btn w-full justify-center"
                aria-label="Reload the 24-hour synthetic benchmark dataset, replacing current records"
              >
                <RefreshCw className="h-4 w-4" aria-hidden />
                Reload 24-Hour Benchmark Dataset
              </button>
              <p className="text-[11px] leading-relaxed text-faint">
                Reloading replaces the currently loaded records with the synthetic benchmark.
              </p>
            </div>
          </div>
        </Panel>
      </div>

      {/* Validation feedback */}
      {validationResult && (
        <Panel
          eyebrow="Validation"
          title="Dataset Validation & Schema Check"
          actions={
            validationResult.isValid ? (
              <span className="flex items-center gap-1.5 text-xs font-medium text-sev-low">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                Ready for Webster Signal Optimization
              </span>
            ) : (
              <SeverityChip severity="critical" label="Review required" />
            )
          }
        >
          {validationResult.errors.length === 0 && validationResult.warnings.length === 0 ? (
            <p className="text-xs leading-relaxed text-steel">
              No schema errors or warnings were reported for the loaded dataset.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {validationResult.errors.length > 0 && (
                <div className="rounded-md border border-[rgba(229,72,77,0.4)] bg-[rgba(229,72,77,0.06)] px-4 py-3">
                  <h4 className="uf-eyebrow text-sev-critical">
                    Errors Found ({validationResult.errors.length})
                  </h4>
                  <ul className="mt-2 list-disc space-y-1 pl-4 text-xs leading-relaxed text-steel">
                    {validationResult.errors.map((err, idx) => (
                      <li key={idx}>{err}</li>
                    ))}
                  </ul>
                </div>
              )}
              {validationResult.warnings.length > 0 && (
                <div className="rounded-md border border-[rgba(217,164,65,0.4)] bg-[rgba(217,164,65,0.06)] px-4 py-3">
                  <h4 className="uf-eyebrow text-sev-moderate">
                    Warnings ({validationResult.warnings.length})
                  </h4>
                  <ul className="mt-2 list-disc space-y-1 pl-4 text-xs leading-relaxed text-steel">
                    {validationResult.warnings.map((warn, idx) => (
                      <li key={idx}>{warn}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </Panel>
      )}

      {/* Raw generated data preview */}
      {previewData.length > 0 && (
        <Panel
          eyebrow="Preview"
          title="Generated 24-Hour Time-Series Traffic Data (First 12 Observations)"
          actions={
            <span className="flex flex-wrap items-center gap-2.5">
              <ProvenanceTag kind="estimated" label="Derived records" />
              <span className="uf-num text-[11px] text-faint">
                Total Records in Active Analytics: {fmtInt(currentRecordCount)}
              </span>
            </span>
          }
          pad={false}
        >
          <div className="overflow-x-auto">
            <table className="uf-table">
              <thead>
                <tr>
                  <th scope="col">Timestamp</th>
                  <th scope="col">Intersection</th>
                  <th scope="col">Direction</th>
                  <th scope="col">Road Name</th>
                  <th scope="col" className="num">Flow (Veh/Min)</th>
                  <th scope="col" className="num">Lanes</th>
                  <th scope="col" className="num">Speed</th>
                  <th scope="col" className="num">Turning (L/S/R)</th>
                  <th scope="col">Condition</th>
                </tr>
              </thead>
              <tbody>
                {previewData.map((r, idx) => (
                  <tr key={idx}>
                    <td className="uf-num font-medium">{r.timestamp}</td>
                    <td className="font-medium">{r.intersection_name || r.intersection_id}</td>
                    <td>
                      <SeverityChip severity="neutral" label={r.approach} dot={false} />
                    </td>
                    <td>{r.road_name}</td>
                    <td className="num font-semibold text-paper">{r.vehicles_per_minute}</td>
                    <td className="num">{r.lanes}</td>
                    <td className="num whitespace-nowrap">{r.speed_limit} km/h</td>
                    <td className="num whitespace-nowrap">
                      {r.left_turn_ratio} / {r.straight_ratio} / {r.right_turn_ratio}
                    </td>
                    <td>
                      {r.incident !== 'None' ? (
                        <SeverityChip severity="moderate" label={r.incident} />
                      ) : (
                        <SeverityChip severity="neutral" label={r.incident} dot={false} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      <ConfirmDialog
        open={showResetConfirm}
        title="Reload synthetic benchmark dataset?"
        detail={`This replaces the ${fmtInt(currentRecordCount)} currently loaded records with the synthetic 24-hour benchmark. Uploaded data will no longer feed the analytics views until it is loaded again.`}
        confirmLabel="Reload benchmark"
        danger
        onConfirm={() => {
          setShowResetConfirm(false);
          onResetDemo();
        }}
        onCancel={() => setShowResetConfirm(false)}
      />
    </div>
  );
};
