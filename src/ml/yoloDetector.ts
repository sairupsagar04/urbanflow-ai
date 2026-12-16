/**
 * Browser YOLO11n inference via onnxruntime-web.
 * The model file is served from /models/yolo11n.onnx (see README for
 * provenance, licence and how to re-export it). Inference runs entirely
 * on the user's device: WebGPU when available, WASM otherwise.
 */
import {
  computeLetterbox,
  decodeYoloOutput,
  nonMaxSuppression,
  type Detection,
} from './detection';

export const MODEL_URL = '/models/yolo11n.onnx';
export const MODEL_INPUT_SIZE = 640;

export interface DetectionRun {
  detections: Detection[];
  inferenceMs: number;
  executionProvider: string;
  imageWidth: number;
  imageHeight: number;
}

type OrtModule = typeof import('onnxruntime-web/wasm');
type OrtSession = Awaited<ReturnType<OrtModule['InferenceSession']['create']>>;

let sessionPromise: Promise<{ ort: OrtModule; session: OrtSession; provider: string }> | null = null;

async function createSession(): Promise<{ ort: OrtModule; session: OrtSession; provider: string }> {
  // Provider-specific entry points are imported lazily so a WASM-only
  // browser never downloads the ~30 MB WebGPU (jsep) runtime, and vice
  // versa. Importing 'onnxruntime-web/all' bundled both.
  const attempts: { provider: string; load: () => Promise<OrtModule> }[] = [];
  if (typeof navigator !== 'undefined' && 'gpu' in navigator) {
    attempts.push({
      provider: 'webgpu',
      load: async () => (await import('onnxruntime-web/webgpu')) as unknown as OrtModule,
    });
  }
  attempts.push({
    provider: 'wasm',
    load: async () => (await import('onnxruntime-web/wasm')) as OrtModule,
  });

  let lastError: unknown = null;
  for (const attempt of attempts) {
    try {
      const ort = await attempt.load();
      // Single-threaded WASM avoids needing cross-origin isolation
      // headers (COOP/COEP) that a plain static host will not send.
      ort.env.wasm.numThreads = 1;
      const session = await ort.InferenceSession.create(MODEL_URL, {
        executionProviders: [attempt.provider],
        graphOptimizationLevel: 'all',
      });
      return { ort, session, provider: attempt.provider };
    } catch (err) {
      lastError = err;
      console.warn(`[yolo] ${attempt.provider} session failed, trying next provider`, err);
    }
  }
  throw new Error(
    `Could not load YOLO model from ${MODEL_URL} on any execution provider. ` +
      `Original error: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
  );
}

export function loadDetector(): Promise<{ provider: string }> {
  if (!sessionPromise) {
    sessionPromise = createSession().catch((err) => {
      sessionPromise = null; // allow retry after a transient failure
      throw err;
    });
  }
  return sessionPromise.then(({ provider }) => ({ provider }));
}

async function loadImage(source: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Image failed to load or decode'));
    img.src = source;
  });
  if (img.naturalWidth === 0 || img.naturalHeight === 0) {
    throw new Error('Image has zero dimensions');
  }
  return img;
}

/** Letterbox to 640x640 with grey (114) padding, return CHW float tensor data. */
function preprocess(img: HTMLImageElement): { data: Float32Array; letterbox: ReturnType<typeof computeLetterbox> } {
  const letterbox = computeLetterbox(img.naturalWidth, img.naturalHeight, MODEL_INPUT_SIZE);
  const canvas = document.createElement('canvas');
  canvas.width = MODEL_INPUT_SIZE;
  canvas.height = MODEL_INPUT_SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  ctx.fillStyle = 'rgb(114,114,114)';
  ctx.fillRect(0, 0, MODEL_INPUT_SIZE, MODEL_INPUT_SIZE);
  const resizedW = Math.round(img.naturalWidth * letterbox.scale);
  const resizedH = Math.round(img.naturalHeight * letterbox.scale);
  ctx.drawImage(img, letterbox.padX, letterbox.padY, resizedW, resizedH);

  const pixels = ctx.getImageData(0, 0, MODEL_INPUT_SIZE, MODEL_INPUT_SIZE).data;
  const plane = MODEL_INPUT_SIZE * MODEL_INPUT_SIZE;
  const data = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    data[i] = pixels[i * 4] / 255; // R
    data[plane + i] = pixels[i * 4 + 1] / 255; // G
    data[2 * plane + i] = pixels[i * 4 + 2] / 255; // B
  }
  return { data, letterbox };
}

export async function detectVehicles(
  imageSource: string,
  confidenceThreshold = 0.35,
): Promise<DetectionRun> {
  if (!sessionPromise) void loadDetector();
  const { ort, session, provider } = await sessionPromise!;
  const img = await loadImage(imageSource);
  const { data, letterbox } = preprocess(img);

  const inputName = session.inputNames[0];
  const tensor = new ort.Tensor('float32', data, [1, 3, MODEL_INPUT_SIZE, MODEL_INPUT_SIZE]);
  const started = performance.now();
  const outputs = await session.run({ [inputName]: tensor });
  const inferenceMs = performance.now() - started;

  const output = outputs[session.outputNames[0]];
  if (!output) throw new Error('Model returned no output tensor');
  const raw = decodeYoloOutput(
    output.data as Float32Array,
    output.dims as readonly number[],
    letterbox,
    confidenceThreshold,
  );
  const detections = nonMaxSuppression(raw, 0.45);
  return {
    detections,
    inferenceMs: Math.round(inferenceMs * 10) / 10,
    executionProvider: provider,
    imageWidth: img.naturalWidth,
    imageHeight: img.naturalHeight,
  };
}
