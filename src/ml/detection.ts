/**
 * Pure, testable core of the Phase 1 detection pipeline.
 * No DOM, no onnxruntime import here: decode + NMS + density arithmetic
 * can be unit-tested in Node with synthetic tensors.
 */

export interface Detection {
  classId: number;
  className: string;
  confidence: number;
  /** Box in original-image pixel coordinates. */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** COCO class ids we count as vehicles, with passenger-car-equivalent weights. */
export const VEHICLE_CLASSES: Record<number, { name: string; pce: number }> = {
  1: { name: 'bicycle', pce: 0.3 },
  2: { name: 'car', pce: 1.0 },
  3: { name: 'motorcycle', pce: 0.5 },
  5: { name: 'bus', pce: 2.5 },
  7: { name: 'truck', pce: 2.5 },
};

export const COCO_CLASS_NAMES: string[] = [
  'person', 'bicycle', 'car', 'motorcycle', 'airplane', 'bus', 'train', 'truck',
  'boat', 'traffic light', 'fire hydrant', 'stop sign', 'parking meter', 'bench',
  'bird', 'cat', 'dog', 'horse', 'sheep', 'cow', 'elephant', 'bear', 'zebra',
  'giraffe', 'backpack', 'umbrella', 'handbag', 'tie', 'suitcase', 'frisbee',
  'skis', 'snowboard', 'sports ball', 'kite', 'baseball bat', 'baseball glove',
  'skateboard', 'surfboard', 'tennis racket', 'bottle', 'wine glass', 'cup',
  'fork', 'knife', 'spoon', 'bowl', 'banana', 'apple', 'sandwich', 'orange',
  'broccoli', 'carrot', 'hot dog', 'pizza', 'donut', 'cake', 'chair', 'couch',
  'potted plant', 'bed', 'dining table', 'toilet', 'tv', 'laptop', 'mouse',
  'remote', 'keyboard', 'cell phone', 'microwave', 'oven', 'toaster', 'sink',
  'refrigerator', 'book', 'clock', 'vase', 'scissors', 'teddy bear',
  'hair drier', 'toothbrush',
];

export interface LetterboxInfo {
  /** Scale applied to the original image to fit the model input. */
  scale: number;
  padX: number;
  padY: number;
  inputSize: number;
  origWidth: number;
  origHeight: number;
}

export function computeLetterbox(
  origWidth: number,
  origHeight: number,
  inputSize = 640,
): LetterboxInfo {
  if (origWidth <= 0 || origHeight <= 0) {
    throw new Error(`Invalid image size ${origWidth}x${origHeight}`);
  }
  const scale = Math.min(inputSize / origWidth, inputSize / origHeight);
  const resizedW = Math.round(origWidth * scale);
  const resizedH = Math.round(origHeight * scale);
  return {
    scale,
    padX: (inputSize - resizedW) / 2,
    padY: (inputSize - resizedH) / 2,
    inputSize,
    origWidth,
    origHeight,
  };
}

/**
 * Decode a YOLOv8/YOLO11 detection head output.
 *
 * Accepts [1, 84, N] (channels-first, Ultralytics default export) or
 * [1, N, 84] (transposed). Anything else throws: silently reshaping an
 * unexpected tensor is how garbage detections get presented as real.
 * Each anchor is [cx, cy, w, h, classScore_0..79] in letterboxed
 * 640x640 coordinates; YOLOv8 has no separate objectness score.
 */
export function decodeYoloOutput(
  data: Float32Array,
  dims: readonly number[],
  letterbox: LetterboxInfo,
  confidenceThreshold = 0.35,
): Detection[] {
  if (dims.length !== 3 || dims[0] !== 1) {
    throw new Error(`Unexpected YOLO output shape [${dims.join(', ')}], expected [1, 84, N] or [1, N, 84]`);
  }
  const channelsFirst = dims[1] === 84;
  const transposed = dims[2] === 84;
  if (!channelsFirst && !transposed) {
    throw new Error(`Unexpected YOLO output shape [${dims.join(', ')}]: neither axis is 84 (4 box + 80 COCO classes)`);
  }
  const anchors = channelsFirst ? dims[2] : dims[1];
  if (data.length !== 84 * anchors) {
    throw new Error(`YOLO output length ${data.length} does not match shape [${dims.join(', ')}]`);
  }
  const at = (channel: number, anchor: number): number =>
    channelsFirst ? data[channel * anchors + anchor] : data[anchor * 84 + channel];

  const detections: Detection[] = [];
  for (let a = 0; a < anchors; a++) {
    let bestClass = -1;
    let bestScore = 0;
    for (let c = 0; c < 80; c++) {
      const score = at(4 + c, a);
      if (score > bestScore) {
        bestScore = score;
        bestClass = c;
      }
    }
    if (bestClass < 0 || bestScore < confidenceThreshold) continue;
    if (!(bestClass in VEHICLE_CLASSES)) continue;

    const cx = at(0, a);
    const cy = at(1, a);
    const w = at(2, a);
    const h = at(3, a);
    // Undo letterbox: subtract padding, divide by scale, clamp to image.
    const x1 = clamp((cx - w / 2 - letterbox.padX) / letterbox.scale, 0, letterbox.origWidth);
    const y1 = clamp((cy - h / 2 - letterbox.padY) / letterbox.scale, 0, letterbox.origHeight);
    const x2 = clamp((cx + w / 2 - letterbox.padX) / letterbox.scale, 0, letterbox.origWidth);
    const y2 = clamp((cy + h / 2 - letterbox.padY) / letterbox.scale, 0, letterbox.origHeight);
    if (x2 - x1 < 2 || y2 - y1 < 2) continue; // degenerate box (e.g. entirely in padding)

    detections.push({
      classId: bestClass,
      className: VEHICLE_CLASSES[bestClass].name,
      confidence: bestScore,
      x1, y1, x2, y2,
    });
  }
  return detections;
}

export function iou(a: Detection, b: Detection): number {
  const ix1 = Math.max(a.x1, b.x1);
  const iy1 = Math.max(a.y1, b.y1);
  const ix2 = Math.min(a.x2, b.x2);
  const iy2 = Math.min(a.y2, b.y2);
  const inter = Math.max(0, ix2 - ix1) * Math.max(0, iy2 - iy1);
  if (inter === 0) return 0;
  const areaA = (a.x2 - a.x1) * (a.y2 - a.y1);
  const areaB = (b.x2 - b.x1) * (b.y2 - b.y1);
  return inter / (areaA + areaB - inter);
}

/** Class-aware non-maximum suppression: a bus overlapping a car keeps both. */
export function nonMaxSuppression(detections: Detection[], iouThreshold = 0.45): Detection[] {
  const sorted = [...detections].sort((a, b) => b.confidence - a.confidence);
  const kept: Detection[] = [];
  for (const candidate of sorted) {
    const suppressed = kept.some(
      (k) => k.classId === candidate.classId && iou(k, candidate) > iouThreshold,
    );
    if (!suppressed) kept.push(candidate);
  }
  return kept;
}

export interface DensityBreakdown {
  counts: Record<string, number>;
  totalVehicles: number;
  /** Sum of passenger-car equivalents across detections. */
  pce: number;
  lanes: number;
  /** PCE that would fill the visible approach at jam spacing. */
  capacityPce: number;
  /** clamp(pce / capacityPce, 0, 1) */
  density: number;
  /** 10 + density * 50, rounded, clamped 10-60. */
  greenTimeSec: number;
  congestionLevel: 'Low' | 'Medium' | 'High';
  formula: string;
}

/**
 * Snapshot occupancy assumption, stated so it can be challenged:
 * the camera is assumed to see ~60 m of approach; at jam spacing a
 * passenger-car equivalent occupies ~6 m, so one lane holds ~10 PCE
 * in frame. Density = detected PCE / (lanes x 10), clamped to [0, 1].
 * This is an occupancy estimate from one still image, not a flow rate.
 */
export const PCE_PER_LANE_IN_FRAME = 10;

export function densityFromDetections(detections: Detection[], lanes: number): DensityBreakdown {
  const safeLanes = Math.max(1, Math.round(lanes) || 1);
  const counts: Record<string, number> = {};
  let pce = 0;
  for (const d of detections) {
    counts[d.className] = (counts[d.className] ?? 0) + 1;
    pce += VEHICLE_CLASSES[d.classId]?.pce ?? 1.0;
  }
  const capacityPce = safeLanes * PCE_PER_LANE_IN_FRAME;
  const density = clamp(pce / capacityPce, 0, 1);
  const greenTimeSec = Math.max(10, Math.min(60, Math.round(10 + density * 50)));
  const congestionLevel: DensityBreakdown['congestionLevel'] =
    density < 0.35 ? 'Low' : density > 0.68 ? 'High' : 'Medium';
  const terms = Object.entries(counts)
    .map(([name, n]) => {
      const weight = Object.values(VEHICLE_CLASSES).find((v) => v.name === name)?.pce ?? 1;
      return `${n} ${name} x ${weight}`;
    })
    .join(' + ') || '0 vehicles';
  return {
    counts,
    totalVehicles: detections.length,
    pce: round2(pce),
    lanes: safeLanes,
    capacityPce,
    density: round3(density),
    greenTimeSec,
    congestionLevel,
    formula: `PCE = ${terms} = ${round2(pce)}; density = ${round2(pce)} / (${safeLanes} lanes x ${PCE_PER_LANE_IN_FRAME} PCE) = ${round3(density)}; green = 10 + ${round3(density)} x 50 = ${greenTimeSec}s`,
  };
}

/**
 * Webster-style proportional green split across approaches for comparison
 * with the per-approach linear mapping. Flow ratio proxy y_i = density_i
 * (already normalised by lanes). Cycle 120 s, lost time 4 phases x
 * (3 s yellow + 1 s all-red) = 16 s, so 104 s of green is allocated
 * proportionally to y_i, clamped to [15, 65] s with redistribution.
 * Approaches with no image (density null) get the minimum green and are
 * excluded from the proportional pool.
 */
export function allocateWebsterGreens(
  densities: (number | null)[],
  options: { cycleSec?: number; minGreenSec?: number; maxGreenSec?: number; lostTimeSec?: number } = {},
): (number | null)[] {
  const cycle = options.cycleSec ?? 120;
  const minG = options.minGreenSec ?? 15;
  const maxG = options.maxGreenSec ?? 65;
  const available = cycle - (options.lostTimeSec ?? 16);
  const present = densities
    .map((d, i) => ({ d, i }))
    .filter((x): x is { d: number; i: number } => x.d !== null);
  const result: (number | null)[] = densities.map(() => null);
  if (present.length === 0) return result;

  const greens = new Map<number, number>();
  let pool = available;
  let active = [...present];
  // Iterative clamping: fix any approach that hits min/max, redistribute rest.
  for (let iter = 0; iter < 10 && active.length > 0; iter++) {
    const totalY = active.reduce((s, x) => s + Math.max(x.d, 0.01), 0);
    const clamped: typeof active = [];
    let changed = false;
    for (const x of active) {
      const raw = (pool * Math.max(x.d, 0.01)) / totalY;
      if (raw < minG) {
        greens.set(x.i, minG);
        pool -= minG;
        changed = true;
      } else if (raw > maxG) {
        greens.set(x.i, maxG);
        pool -= maxG;
        changed = true;
      } else {
        clamped.push(x);
      }
    }
    if (!changed) {
      const totalY2 = clamped.reduce((s, x) => s + Math.max(x.d, 0.01), 0);
      for (const x of clamped) greens.set(x.i, (pool * Math.max(x.d, 0.01)) / totalY2);
      active = [];
      break;
    }
    active = clamped;
  }
  for (const x of active) greens.set(x.i, minG);

  // Round to whole seconds, then fix rounding drift on the largest green.
  let rounded = present.map((x) => ({ i: x.i, g: Math.round(greens.get(x.i) ?? minG) }));
  const drift = available - rounded.reduce((s, x) => s + x.g, 0);
  if (drift !== 0 && rounded.length > 0) {
    const largest = rounded.reduce((a, b) => (b.g > a.g ? b : a));
    largest.g = clamp(largest.g + drift, minG, maxG);
  }
  for (const x of rounded) result[x.i] = x.g;
  return result;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}
function round2(v: number): number {
  return Math.round(v * 100) / 100;
}
function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}
