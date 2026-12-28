import { describe, it, expect } from "vitest";
import {
  srgbToLinear,
  linearToSrgb,
  hexToRgb,
  rgbToHex,
  nearestResizeRgb,
  fitDimensionsWithinPixelBounds,
} from "@/domain/color.ts";

describe("srgb<->linear", () => {
  it("round-trips within 1e-6", () => {
    for (const x of [0, 0.01, 0.04045, 0.2, 0.5, 0.9, 1]) {
      expect(linearToSrgb(srgbToLinear(x))).toBeCloseTo(x, 6);
    }
  });
  it("piecewise knee at 0.04045", () => {
    expect(srgbToLinear(0.04)).toBeCloseTo(0.04 / 12.92, 10);
    expect(srgbToLinear(0.05)).toBeCloseTo(Math.pow((0.05 + 0.055) / 1.055, 2.4), 10);
  });
  it("clamps input range (output stays within [0,1])", () => {
    expect(linearToSrgb(-1)).toBe(0);
    expect(linearToSrgb(2)).toBeCloseTo(1, 12);
    expect(linearToSrgb(2)).toBeLessThanOrEqual(1);
  });
});

describe("hex<->rgb", () => {
  it("parses and formats exactly", () => {
    expect(hexToRgb("#00b45a")).toEqual([0, 180, 90]);
    expect(hexToRgb("f26fb0")).toEqual([242, 111, 176]);
    expect(rgbToHex(0, 180, 90)).toBe("#00b45a");
    expect(rgbToHex(216, 214, 215)).toBe("#d8d6d7");
  });
});

describe("nearestResizeRgb", () => {
  it("returns the same buffer reference when dimensions already match", () => {
    const src = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(nearestResizeRgb(src, 2, 2, 2, 2)).toBe(src);
  });

  it("upscales 2x2 to 4x4 preserving each quadrant color", () => {
    const src = new Uint8Array([
      255, 0, 0,   0, 255, 0,
      0, 0, 255,   255, 255, 0,
    ]);
    const out = nearestResizeRgb(src, 2, 2, 4, 4);
    expect(out.length).toBe(4 * 4 * 3);
    const px = (x: number, y: number) => Array.from(out.slice((y * 4 + x) * 3, (y * 4 + x) * 3 + 3));
    expect(px(0, 0)).toEqual([255, 0, 0]);
    expect(px(1, 1)).toEqual([255, 0, 0]);
    expect(px(2, 0)).toEqual([0, 255, 0]);
    expect(px(3, 1)).toEqual([0, 255, 0]);
    expect(px(0, 2)).toEqual([0, 0, 255]);
    expect(px(3, 3)).toEqual([255, 255, 0]);
  });

  it("downscales 4x4 to 2x2 cleanly", () => {
    const src = new Uint8Array(4 * 4 * 3);
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        const i = (y * 4 + x) * 3;
        src[i] = x * 50;
        src[i + 1] = y * 50;
        src[i + 2] = 10;
      }
    }
    const out = nearestResizeRgb(src, 4, 4, 2, 2);
    expect(out.length).toBe(2 * 2 * 3);
    expect(Array.from(out.slice(0, 3))).toEqual([0, 0, 10]);
    expect(Array.from(out.slice(3, 6))).toEqual([100, 0, 10]);
    expect(Array.from(out.slice(6, 9))).toEqual([0, 100, 10]);
    expect(Array.from(out.slice(9, 12))).toEqual([100, 100, 10]);
  });
});

describe("fitDimensionsWithinPixelBounds", () => {
  it("leaves images already within bounds unchanged", () => {
    expect(fitDimensionsWithinPixelBounds(768, 768, 280, 1568, 78_400, 2_458_624)).toEqual({
      width: 768,
      height: 768,
    });
  });

  it("upscales tiny 16x16 images to at least 280x280", () => {
    const out = fitDimensionsWithinPixelBounds(16, 16, 280, 1568, 78_400, 2_458_624);
    expect(out.width).toBeGreaterThanOrEqual(280);
    expect(out.height).toBeGreaterThanOrEqual(280);
    expect(out.width * out.height).toBeGreaterThanOrEqual(78_400);
  });

  it("downscales 4096x4096 images to at most 1568x1568", () => {
    const out = fitDimensionsWithinPixelBounds(4096, 4096, 280, 1568, 78_400, 2_458_624);
    expect(out.width).toBeLessThanOrEqual(1568);
    expect(out.height).toBeLessThanOrEqual(1568);
    expect(out.width * out.height).toBeLessThanOrEqual(2_458_624);
  });
});
