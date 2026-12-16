import { describe, expect, it } from 'vitest';
import {
  allocateWebsterGreens,
  computeLetterbox,
  decodeYoloOutput,
  densityFromDetections,
  iou,
  nonMaxSuppression,
  type Detection,
} from './detection';

const det = (partial: Partial<Detection>): Detection => ({
  classId: 2,
  className: 'car',
  confidence: 0.9,
  x1: 0, y1: 0, x2: 100, y2: 100,
  ...partial,
});

describe('computeLetterbox', () => {
  it('pads the short side symmetrically', () => {
    const lb = computeLetterbox(1280, 720, 640);
    expect(lb.scale).toBeCloseTo(0.5);
    expect(lb.padX).toBe(0);
    expect(lb.padY).toBe(140);
  });
  it('rejects zero-size images', () => {
    expect(() => computeLetterbox(0, 720)).toThrow();
  });
});

describe('decodeYoloOutput', () => {
  const lb = computeLetterbox(640, 640, 640); // scale 1, no padding
  function tensor(anchors: { cx: number; cy: number; w: number; h: number; cls: number; score: number }[]) {
    const n = anchors.length;
    const data = new Float32Array(84 * n);
    anchors.forEach((a, i) => {
      data[0 * n + i] = a.cx;
      data[1 * n + i] = a.cy;
      data[2 * n + i] = a.w;
      data[3 * n + i] = a.h;
      data[(4 + a.cls) * n + i] = a.score;
    });
    return { data, dims: [1, 84, n] as const };
  }

  it('decodes a car and maps box coordinates back to the image', () => {
    const { data, dims } = tensor([{ cx: 320, cy: 320, w: 100, h: 50, cls: 2, score: 0.9 }]);
    const out = decodeYoloOutput(data, dims, lb, 0.35);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ className: 'car', x1: 270, y1: 295, x2: 370, y2: 345 });
  });

  it('filters non-vehicle classes and low confidence', () => {
    const { data, dims } = tensor([
      { cx: 100, cy: 100, w: 40, h: 80, cls: 0, score: 0.95 }, // person
      { cx: 300, cy: 300, w: 80, h: 40, cls: 2, score: 0.2 }, // car below threshold
      { cx: 500, cy: 500, w: 60, h: 60, cls: 3, score: 0.8 }, // motorcycle
    ]);
    const out = decodeYoloOutput(data, dims, lb, 0.35);
    expect(out.map((d) => d.className)).toEqual(['motorcycle']);
  });

  it('accepts transposed [1, N, 84] output', () => {
    const n = 1;
    const data = new Float32Array(84 * n);
    data[0] = 320; data[1] = 320; data[2] = 100; data[3] = 50; data[4 + 5] = 0.88;
    const out = decodeYoloOutput(data, [1, n, 84], lb, 0.35);
    expect(out[0].className).toBe('bus');
  });

  it('throws on an unexpected shape instead of guessing', () => {
    expect(() => decodeYoloOutput(new Float32Array(10), [1, 10, 10], lb)).toThrow(/Unexpected YOLO output shape/);
  });

  it('undoes letterbox padding and scale', () => {
    const lb2 = computeLetterbox(1280, 720, 640); // scale .5, padY 140
    const { data, dims } = tensor([{ cx: 320, cy: 320, w: 100, h: 100, cls: 2, score: 0.9 }]);
    const out = decodeYoloOutput(data, dims, lb2, 0.35);
    // x: (320-50)/.5=540 .. (320+50)/.5=740 ; y: (320-50-140)/.5=260 .. (320+50-140)/.5=460
    expect(out[0]).toMatchObject({ x1: 540, x2: 740, y1: 260, y2: 460 });
  });
});

describe('nonMaxSuppression', () => {
  it('suppresses same-class duplicates, keeps the higher confidence', () => {
    const kept = nonMaxSuppression([
      det({ confidence: 0.9 }),
      det({ confidence: 0.8, x1: 5, y1: 5, x2: 105, y2: 105 }),
      det({ confidence: 0.7, x1: 300, y1: 300, x2: 400, y2: 400 }),
    ]);
    expect(kept.map((d) => d.confidence)).toEqual([0.9, 0.7]);
  });
  it('keeps overlapping boxes of different classes', () => {
    const kept = nonMaxSuppression([
      det({ confidence: 0.9 }),
      det({ confidence: 0.85, classId: 5, className: 'bus' }),
    ]);
    expect(kept).toHaveLength(2);
  });
  it('iou of identical boxes is 1, disjoint is 0', () => {
    expect(iou(det({}), det({}))).toBeCloseTo(1);
    expect(iou(det({}), det({ x1: 200, x2: 300 }))).toBe(0);
  });
});

describe('densityFromDetections', () => {
  it('weights by PCE and normalises by lanes x 10', () => {
    const dets = [
      ...Array.from({ length: 10 }, () => det({})),
      det({ classId: 5, className: 'bus' }),
      det({ classId: 3, className: 'motorcycle' }),
      det({ classId: 3, className: 'motorcycle' }),
    ]; // PCE = 10 + 2.5 + 0.5 + 0.5 = 13.5 ; capacity 3 lanes = 30
    const r = densityFromDetections(dets, 3);
    expect(r.pce).toBe(13.5);
    expect(r.density).toBe(0.45);
    expect(r.greenTimeSec).toBe(33); // 10 + 0.45*50 = 32.5 -> 33
    expect(r.congestionLevel).toBe('Medium');
    expect(r.formula).toContain('13.5 / (3 lanes x 10 PCE)');
  });
  it('empty approach gives density 0 and minimum green, not an invented value', () => {
    const r = densityFromDetections([], 3);
    expect(r.density).toBe(0);
    expect(r.greenTimeSec).toBe(10);
    expect(r.congestionLevel).toBe('Low');
  });
  it('clamps density at 1 under gridlock counts', () => {
    const r = densityFromDetections(Array.from({ length: 80 }, () => det({})), 2);
    expect(r.density).toBe(1);
    expect(r.greenTimeSec).toBe(60);
    expect(r.congestionLevel).toBe('High');
  });
});

describe('allocateWebsterGreens', () => {
  it('splits 104s of green proportionally to density', () => {
    const g = allocateWebsterGreens([0.8, 0.4, 0.4, 0.4]);
    expect(g.reduce<number>((s, v) => s + (v ?? 0), 0)).toBe(104);
    expect(g[0]).toBeGreaterThan(g[1]!);
  });
  it('clamps to min/max green and still sums to available green', () => {
    const g = allocateWebsterGreens([1, 0.01, 0.01, 0.01]);
    expect(Math.min(...(g as number[]))).toBeGreaterThanOrEqual(15);
    expect(Math.max(...(g as number[]))).toBeLessThanOrEqual(65);
    expect(g.reduce<number>((s, v) => s + (v ?? 0), 0)).toBe(104);
  });
  it('excludes missing approaches', () => {
    const g = allocateWebsterGreens([0.5, null, 0.5, null]);
    expect(g[1]).toBeNull();
    expect(g[0]).toBe(52);
    expect(g[2]).toBe(52);
  });
  it('all zero densities still allocate (equal split via floor)', () => {
    const g = allocateWebsterGreens([0, 0, 0, 0]);
    expect(g).toEqual([26, 26, 26, 26]);
  });
});
