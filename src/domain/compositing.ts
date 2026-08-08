// Pure 4-background compositing solve — faithful port of
// phantomatte.domain.compositing.solve (operation order preserved). Typed arrays
// only; no DOM/SDK. Runs in the Web Worker and is directly unit-testable.

import { srgbToLinear, linearToSrgb } from "./color.ts";
import { FitError } from "./errors.ts";
import { mat, matmul, transpose, pinv, type Mat } from "./linalg.ts";
import type { SolveOutput } from "./models.ts";

export const EXPECTED_BAND_COUNT = 4;
const DEFAULT_KEYS = ["light_gray", "dark_gray", "green", "pink"];

/** Border mask (bool as Uint8) — exact port of Python border_mask. */
export function borderMask(h: number, w: number): Uint8Array {
  const m = new Uint8Array(h * w);
  const set = (y0: number, y1: number, x0: number, x1: number, v: number) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * w + x] = v;
  };
  set(0, Math.floor(h / 8), 0, w, 1);
  set(0, Math.floor((7 * h) / 8), 0, Math.floor(w / 10), 1);
  set(0, Math.floor((7 * h) / 8), w - Math.floor(w / 10), w, 1);
  set(h - Math.floor(h / 8), h, 0, w, 0);
  set(h - Math.floor(h / 4), h, w - Math.floor(w / 6), w, 0);
  return m;
}

/** Per-band median RGB over the masked pixels (matches np.median over mask). */
function medianBg(band: Uint8Array, mask: Uint8Array, h: number, w: number): [number, number, number] {
  const idx: number[] = [];
  for (let i = 0; i < h * w; i++) if (mask[i]) idx.push(i);
  const median = (ch: number): number => {
    const vals = new Float64Array(idx.length);
    for (let j = 0; j < idx.length; j++) vals[j] = band[idx[j] * 3 + ch];
    vals.sort();
    const n = vals.length;
    if (n === 0) return 0;
    return n % 2 ? vals[(n - 1) / 2] : (vals[n / 2 - 1] + vals[n / 2]) / 2;
  };
  return [median(0), median(1), median(2)];
}

export function makeCheckerboard(h: number, w: number, size = 32): Uint8Array {
  const out = new Uint8Array(h * w * 3);
  const c1 = 230;
  const c2 = 185;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const on = (Math.floor(x / size) + Math.floor(y / size)) % 2 === 0;
      const v = on ? c1 : c2;
      const o = (y * w + x) * 3;
      out[o] = v;
      out[o + 1] = v;
      out[o + 2] = v;
    }
  }
  return out;
}

/** Composite an RGBA8 buffer over a solid bg → RGB8. */
export function compositeRgbaOverBg(rgba8: Uint8Array, bg: [number, number, number], h: number, w: number): Uint8Array {
  const out = new Uint8Array(h * w * 3);
  for (let i = 0; i < h * w; i++) {
    const a = rgba8[i * 4 + 3] / 255;
    for (let c = 0; c < 3; c++) {
      const fg = rgba8[i * 4 + c] / 255;
      const v = fg * a + (bg[c] / 255) * (1 - a);
      out[i * 3 + c] = Math.round(Math.min(Math.max(v, 0), 1) * 255);
    }
  }
  return out;
}

/**
 * Solve the compositing equation over K=4 equal-size RGB bands.
 * @param bands array of K Uint8 RGB buffers (each h*w*3)
 */
export function solve(
  bands: Uint8Array[],
  h: number,
  w: number,
  keys: string[] = DEFAULT_KEYS,
  onProgress?: (fraction: number) => void,
): SolveOutput {
  const K = bands.length;
  if (K !== EXPECTED_BAND_COUNT) throw new FitError(`solve expects ${EXPECTED_BAND_COUNT} bands, got ${K}`);
  if (keys.length !== K) throw new FitError(`keys length ${keys.length} != band count ${K}`);

  let mask = borderMask(h, w);
  let anyMask = false;
  for (let i = 0; i < mask.length; i++) if (mask[i]) { anyMask = true; break; }
  if (!anyMask) mask = new Uint8Array(h * w).fill(1);

  const bgRgb: [number, number, number][] = bands.map((b) => medianBg(b, mask, h, w));
  const bgLin = bgRgb.map((c) => [srgbToLinear(c[0] / 255), srgbToLinear(c[1] / 255), srgbToLinear(c[2] / 255)]);

  // A: (K*3) x 4
  const A = mat(K * 3, 4);
  for (let k = 0; k < K; k++) {
    for (let c = 0; c < 3; c++) {
      const row = k * 3 + c;
      A.data[row * 4 + c] = 1.0;
      A.data[row * 4 + 3] = -bgLin[k][c];
    }
  }
  const pinvA: Mat = pinv(A); // 4 x (K*3)
  const At = transpose(A); // 4 x (K*3) -> use for residual (x @ Aᵀ)

  const npix = h * w;
  const rgba8 = new Uint8Array(npix * 4);
  const alpha8 = new Uint8Array(npix);
  const residual = new Float64Array(npix);

  // Precompute per-band linear pixel access; y[row] = lin(pixel) - bgLin
  const yrow = new Float64Array(K * 3);
  const eps = 1e-6;
  const progressStep = Math.max(1, Math.floor(npix / 20));

  for (let p = 0; p < npix; p++) {
    for (let k = 0; k < K; k++) {
      const band = bands[k];
      for (let c = 0; c < 3; c++) {
        const lin = srgbToLinear(band[p * 3 + c] / 255);
        yrow[k * 3 + c] = lin - bgLin[k][c];
      }
    }
    // x = pinvA · y   (4-vector)
    let x0 = 0, x1 = 0, x2 = 0, x3 = 0;
    for (let j = 0; j < K * 3; j++) {
      const yj = yrow[j];
      x0 += pinvA.data[0 * (K * 3) + j] * yj;
      x1 += pinvA.data[1 * (K * 3) + j] * yj;
      x2 += pinvA.data[2 * (K * 3) + j] * yj;
      x3 += pinvA.data[3 * (K * 3) + j] * yj;
    }
    const alpha = x3;
    const alphaC = Math.min(Math.max(alpha, 0), 1);
    // unpremultiply
    let fr = 0, fg = 0, fb = 0;
    if (alpha > eps) {
      fr = x0 / alpha;
      fg = x1 / alpha;
      fb = x2 / alpha;
    }
    fr = Math.min(Math.max(fr, 0), 1);
    fg = Math.min(Math.max(fg, 0), 1);
    fb = Math.min(Math.max(fb, 0), 1);

    // residual: yhat = x @ Aᵀ  (K*3 vector), RMS over K*3
    let sq = 0;
    for (let row = 0; row < K * 3; row++) {
      const yhat =
        x0 * At.data[0 * (K * 3) + row] +
        x1 * At.data[1 * (K * 3) + row] +
        x2 * At.data[2 * (K * 3) + row] +
        x3 * At.data[3 * (K * 3) + row];
      const d = yrow[row] - yhat;
      sq += d * d;
    }
    residual[p] = Math.sqrt(sq / (K * 3));

    rgba8[p * 4] = Math.round(Math.min(Math.max(linearToSrgb(fr), 0), 1) * 255);
    rgba8[p * 4 + 1] = Math.round(Math.min(Math.max(linearToSrgb(fg), 0), 1) * 255);
    rgba8[p * 4 + 2] = Math.round(Math.min(Math.max(linearToSrgb(fb), 0), 1) * 255);
    rgba8[p * 4 + 3] = Math.round(alphaC * 255);
    alpha8[p] = Math.round(alphaC * 255);

    if (onProgress && p % progressStep === 0) onProgress(p / npix);
  }
  onProgress?.(1);

  const estimatedBackgrounds: Record<string, [number, number, number]> = {};
  keys.forEach((key, i) => {
    estimatedBackgrounds[key] = [
      Math.trunc(bgRgb[i][0]),
      Math.trunc(bgRgb[i][1]),
      Math.trunc(bgRgb[i][2]),
    ];
  });

  return { rgba8, alpha: alpha8, residual, width: w, height: h, estimatedBackgrounds };
}

// ---- previews ----

export function renderCheckerPreview(rgba8: Uint8Array, h: number, w: number): Uint8Array {
  const checker = makeCheckerboard(h, w, 32);
  const out = new Uint8Array(h * w * 3);
  for (let i = 0; i < h * w; i++) {
    const a = rgba8[i * 4 + 3] / 255;
    for (let c = 0; c < 3; c++) {
      const rgb = rgba8[i * 4 + c] / 255;
      const v = rgb * a + (checker[i * 3 + c] / 255) * (1 - a);
      out[i * 3 + c] = Math.round(Math.min(Math.max(v, 0), 1) * 255);
    }
  }
  return out;
}

export function renderBluePreview(rgba8: Uint8Array, h: number, w: number): Uint8Array {
  return compositeRgbaOverBg(rgba8, [85, 135, 230], h, w);
}

export function renderFitErrorMap(residual: Float64Array): Uint8Array {
  let max = 0;
  for (let i = 0; i < residual.length; i++) if (residual[i] > max) max = residual[i];
  const denom = Math.max(max, 1e-9);
  const out = new Uint8Array(residual.length);
  for (let i = 0; i < residual.length; i++) out[i] = Math.round((residual[i] / denom) * 255);
  return out;
}

// silence unused import in some build configs
void matmul;
