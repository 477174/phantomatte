import { describe, it, expect } from "vitest";
import { srgbToLinear, linearToSrgb, hexToRgb, rgbToHex } from "@/domain/color.ts";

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
