// Pure color math (mirrors compositing.srgb_to_linear / linear_to_srgb + hex).

/** sRGB [0..255] or [0..1]? Python operates on /255 then piecewise. We take
 * normalized [0..1] in, [0..1] out — matching srgb_to_linear(x/255). */
export function srgbToLinear(x: number): number {
  return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
}

export function linearToSrgb(x: number): number {
  const c = Math.min(Math.max(x, 0), 1);
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

/** Vectorized over a Float64Array in-place-safe copy. */
export function srgbToLinearArray(src: Float64Array): Float64Array {
  const out = new Float64Array(src.length);
  for (let i = 0; i < src.length; i++) out[i] = srgbToLinear(src[i] / 255);
  return out;
}

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace(/^#/, "");
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const c = (v: number) => Math.round(Math.min(Math.max(v, 0), 255)).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** Nearest-neighbor resize of a row-major RGB uint8 buffer to (dstW, dstH). */
export function nearestResizeRgb(
  src: Uint8Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): Uint8Array {
  if (srcW === dstW && srcH === dstH) return src;
  const out = new Uint8Array(dstW * dstH * 3);
  for (let y = 0; y < dstH; y++) {
    const sy = Math.min(srcH - 1, Math.floor((y * srcH) / dstH));
    for (let x = 0; x < dstW; x++) {
      const sx = Math.min(srcW - 1, Math.floor((x * srcW) / dstW));
      const si = (sy * srcW + sx) * 3;
      const di = (y * dstW + x) * 3;
      out[di] = src[si];
      out[di + 1] = src[si + 1];
      out[di + 2] = src[si + 2];
    }
  }
  return out;
}

/** Scale dimensions proportionally so both axes lie in [minDim, maxDim] and total area lies in [minPixels, maxPixels]. */
export function fitDimensionsWithinPixelBounds(
  w: number,
  h: number,
  minDim: number,
  maxDim: number,
  minPixels: number,
  maxPixels: number,
): { width: number; height: number } {
  const area = w * h;
  if (w >= minDim && h >= minDim && w <= maxDim && h <= maxDim && area >= minPixels && area <= maxPixels) {
    return { width: w, height: h };
  }
  const minAxis = Math.min(w, h);
  const maxAxis = Math.max(w, h);
  let scale = 1;
  if (minAxis * scale < minDim) scale = Math.max(scale, minDim / minAxis);
  if (area * scale * scale < minPixels) scale = Math.max(scale, Math.sqrt(minPixels / area));
  if (maxAxis * scale > maxDim) scale = Math.min(scale, maxDim / maxAxis);
  if (area * scale * scale > maxPixels) scale = Math.min(scale, Math.sqrt(maxPixels / area));

  let width = Math.round(w * scale);
  let height = Math.round(h * scale);
  width = Math.min(maxDim, Math.max(minDim, width));
  height = Math.min(maxDim, Math.max(minDim, height));
  return { width, height };
}
