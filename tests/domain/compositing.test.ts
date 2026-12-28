import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { solve, borderMask, makeCheckerboard, renderBluePreview } from "@/domain/compositing.ts";
import { srgbToLinear, linearToSrgb, hexToRgb } from "@/domain/color.ts";

const FIX_DIR = join(__dirname, "../../fixtures/solve");

interface Fixture {
  name: string;
  keys: string[];
  height: number;
  width: number;
  bands: number[][];
  expected: {
    rgba8: number[];
    alpha8: number[];
    residual: number[];
    estimated_backgrounds: Record<string, number[]>;
  };
  truth_alpha8?: number[];
}

function loadFixtures(): Fixture[] {
  return readdirSync(FIX_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(join(FIX_DIR, f), "utf8")) as Fixture);
}

describe("compositing.solve — ORACLE (golden fixtures from Python, W-B/BLOCK-3)", () => {
  const fixtures = loadFixtures();
  it("has fixtures", () => expect(fixtures.length).toBeGreaterThan(0));

  for (const fx of loadFixtures()) {
    it(`matches Python for ${fx.name} (${fx.height}x${fx.width})`, () => {
      const bands = fx.bands.map((b) => Uint8Array.from(b));
      const out = solve(bands, fx.height, fx.width, fx.keys);

      // alpha within <= 2/255 MAE
      let alphaMae = 0;
      for (let i = 0; i < out.alpha.length; i++) alphaMae += Math.abs(out.alpha[i] - fx.expected.alpha8[i]);
      alphaMae /= out.alpha.length;
      expect(alphaMae).toBeLessThanOrEqual(2);

      // rgba within <= 2/255 MAE
      let rgbaMae = 0;
      for (let i = 0; i < out.rgba8.length; i++) rgbaMae += Math.abs(out.rgba8[i] - fx.expected.rgba8[i]);
      rgbaMae /= out.rgba8.length;
      expect(rgbaMae).toBeLessThanOrEqual(2);

      // residual within 1e-3
      for (let i = 0; i < out.residual.length; i++) {
        expect(Math.abs(out.residual[i] - fx.expected.residual[i])).toBeLessThan(1e-3);
      }

      // estimated backgrounds within 1 LSB
      for (const key of fx.keys) {
        const got = out.estimatedBackgrounds[key];
        const exp = fx.expected.estimated_backgrounds[key];
        for (let c = 0; c < 3; c++) expect(Math.abs(got[c] - exp[c])).toBeLessThanOrEqual(1);
      }
    });
  }
});

describe("compositing.solve — recovery + invariants", () => {
  const KEYS = ["light_gray", "dark_gray", "green", "pink"];
  const HEXES = ["#d8d8d8", "#2A2A2A", "#00b45a", "#f26fb0"];

  function composite(truthRgba: Uint8Array, hex: string, h: number, w: number): Uint8Array {
    const bg = hexToRgb(hex);
    const bgLin = bg.map((v) => srgbToLinear(v / 255));
    const out = new Uint8Array(h * w * 3);
    for (let i = 0; i < h * w; i++) {
      const a = truthRgba[i * 4 + 3] / 255;
      for (let c = 0; c < 3; c++) {
        const fgLin = srgbToLinear(truthRgba[i * 4 + c] / 255);
        const obs = fgLin * a + bgLin[c] * (1 - a);
        out[i * 3 + c] = Math.round(Math.min(Math.max(linearToSrgb(obs), 0), 1) * 255);
      }
    }
    return out;
  }

  it("recovers a known alpha within MAE < 0.05 on the interior", () => {
    const h = 40, w = 40;
    const truth = new Uint8Array(h * w * 4);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        truth[i * 4] = Math.round((x / w) * 255);
        truth[i * 4 + 1] = Math.round((y / h) * 255);
        truth[i * 4 + 2] = 128;
        const inner = x > 10 && x < 30 && y > 10 && y < 30;
        truth[i * 4 + 3] = inner ? Math.round(((x - 10) / 20) * 255) : 0;
      }
    const bands = HEXES.map((hex) => composite(truth, hex, h, w));
    const out = solve(bands, h, w, KEYS);

    let mae = 0, n = 0, sumsq = 0, sum = 0;
    for (let y = 12; y < 28; y++)
      for (let x = 12; x < 28; x++) {
        const i = y * w + x;
        const rec = out.alpha[i] / 255;
        const want = truth[i * 4 + 3] / 255;
        mae += Math.abs(rec - want);
        sum += rec; sumsq += rec * rec; n++;
      }
    mae /= n;
    const std = Math.sqrt(sumsq / n - (sum / n) ** 2);
    expect(mae).toBeLessThan(0.05);
    expect(std).toBeGreaterThan(0.1); // not flat
  });

  it("invariants: alpha in [0,255], residual >= 0", () => {
    const h = 8, w = 8;
    const bands = HEXES.map((hex) => {
      const bg = hexToRgb(hex);
      const b = new Uint8Array(h * w * 3);
      for (let i = 0; i < h * w; i++) { b[i * 3] = bg[0]; b[i * 3 + 1] = bg[1]; b[i * 3 + 2] = bg[2]; }
      return b;
    });
    const out = solve(bands, h, w, KEYS);
    for (const a of out.alpha) expect(a).toBeGreaterThanOrEqual(0), expect(a).toBeLessThanOrEqual(255);
    for (const r of out.residual) expect(r).toBeGreaterThanOrEqual(0);
  });

  it("throws on wrong band count", () => {
    expect(() => solve([new Uint8Array(3)], 1, 1, KEYS)).toThrow();
  });
});

describe("compositing previews", () => {
  it("checkerboard uses 230/185", () => {
    const cb = makeCheckerboard(64, 64, 32);
    const vals = new Set([cb[0], cb[32 * 3]]);
    expect(vals.has(230)).toBe(true);
    expect(vals.has(185)).toBe(true);
  });
  it("blue preview composites over [85,135,230]", () => {
    const rgba = new Uint8Array([0, 0, 0, 0]); // fully transparent 1px
    const out = renderBluePreview(rgba, 1, 1);
    expect([out[0], out[1], out[2]]).toEqual([85, 135, 230]);
  });
  it("borderMask marks the top strip", () => {
    const m = borderMask(80, 80);
    expect(m[0]).toBe(1); // top-left corner in border
  });
});
