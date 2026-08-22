// Integration test for the RESUME-after-restore crash fix.
//
// Repro of the bug: after a session is restored, its images are lightweight
// placeholders (real dims, EMPTY pixel buffer). Resume passed those straight to
// the use case, whose first stage encodes the source image
// (`codec.encode` -> `new ImageData(emptyData, w, h)`), throwing
// "The input data has zero elements" -> "PipelineFailed · solve: encode failed".
//
// The fix: before executing, the runner materializes the input (and every reused
// artifact) back to full-resolution RGBA from its persisted PNG blob. This test
// drives the real store: seed + restore a session so inputImage is an empty
// placeholder, then assert materializeRaster turns it into a real, encodable
// image (non-empty buffer of the decoded size).

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { useStore, setDecoderFactory, materializeRaster } from "@/ui/store.ts";
import type { DecodedImage, ImageDecoderPort } from "@/adapters/outbound/workerDecodeClient.ts";
import { defaultSettings } from "@/application/settings.ts";
import { clearSession, saveSessionImage } from "@/adapters/outbound/sessionStore.ts";
import type { ExtractionResult, RasterImage } from "@/domain/models.ts";

const fakeBlob = () => new Blob([new Uint8Array([1, 2, 3, 4])], { type: "image/png" });
const img = (): RasterImage => ({ width: 2, height: 2, channels: 4, data: new Uint8Array(16).fill(9) });
const result = (): ExtractionResult => ({
  rgba: img(), alpha: img(), estimatedBackgrounds: {},
  classification: { colorName: "azul", isGraphicDesign: false, isBackgroundASolidColor: true, hasTranslucidObject: false },
  checkerPreview: null, bluePreview: null, fitErrorMap: null,
});

const fakeBitmap = (w: number, h: number) => ({ width: w, height: h, close() {} }) as unknown as ImageBitmap;

// Decoder that returns real DIMENSIONS + a display bitmap, but NO full-res buffer
// (exactly what the production worker does) — so restored images are placeholders.
class DimsDecoder implements ImageDecoderPort {
  disposed = false;
  async decodeBlob(_blob: Blob, _signal?: AbortSignal): Promise<DecodedImage> {
    return { width: 512, height: 512, bitmap: fakeBitmap(256, 256) };
  }
  dispose(): void { this.disposed = true; }
}

// codec.decode (used by materializeRaster) needs canvas APIs jsdom lacks; stub
// them to yield a full-res RGBA buffer of the decoded dimensions.
function stubCanvasDecode() {
  (globalThis as unknown as { createImageBitmap: unknown }).createImageBitmap = vi.fn(async () => fakeBitmap(512, 512));
  (globalThis as unknown as { ImageData: unknown }).ImageData = class {
    constructor(public data: Uint8ClampedArray, public width: number, public height: number) {}
  };
  const orig = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
    if (tag === "canvas") {
      const ctx = {
        drawImage: vi.fn(),
        getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(180) }),
      } as unknown as CanvasRenderingContext2D;
      return { width: 0, height: 0, getContext: () => ctx } as unknown as HTMLElement;
    }
    return orig(tag);
  });
}

beforeEach(async () => {
  localStorage.clear();
  await clearSession();
  useStore.setState({ settings: defaultSettings(), inputImage: null, locked: false, hydrated: false, hydration: { status: "idle", done: 0, total: 0, current: null } });
  useStore.getState().resetRun();
  setDecoderFactory(() => new DimsDecoder());
});
afterEach(() => {
  vi.restoreAllMocks();
  setDecoderFactory(() => ({ decodeBlob: async () => ({ width: 2, height: 2, bitmap: null }), dispose() {} }));
});

// Seed a FAILED run (classification not reached) + persist the input blob, then
// wipe memory so hydrate rebuilds it from IDB — mirrors the reproduced scenario.
async function seedFailedSessionWithInput() {
  const s = useStore.getState();
  s.setInputImage(img());
  s.startRun();
  // a failure BEFORE any AI stage completed (only input persisted)
  useStore.getState().applyEvent({ type: "PipelineFailed", runId: "r", stage: "classification", error: "boom" });
  await new Promise((r) => setTimeout(r, 40));
  await saveSessionImage("input", fakeBlob());
  useStore.setState({ inputImage: null, hydrated: false });
}

async function seedCompletedSession() {
  const s = useStore.getState();
  s.setInputImage(img());
  s.startRun();
  const T = [
    { key: "light_gray", hex: "#d8d8d8" },
    { key: "dark_gray", hex: "#2A2A2A" },
    { key: "green", hex: "#00b45a" },
    { key: "pink", hex: "#f26fb0" },
  ];
  useStore.getState().applyEvent({ type: "ClassificationCompleted", runId: "r", classification: result().classification, rawArguments: {}, prompt: "p" });
  useStore.getState().applyEvent({ type: "BranchSelected", runId: "r", branch: "B", effectiveColor: "branco", isDesign: true, reason: "x" });
  useStore.getState().applyEvent({ type: "PreWhitenCompleted", runId: "r", image: img(), prompt: "pw" });
  for (const t of T) useStore.getState().applyEvent({ type: "RecolorCompleted", runId: "r", target: t, image: img(), prompt: t.key });
  useStore.getState().applyEvent({ type: "PipelineCompleted", runId: "r", result: result() });
  await new Promise((r) => setTimeout(r, 40));
  await Promise.all([
    saveSessionImage("input", fakeBlob()),
    saveSessionImage("prewhiten", fakeBlob()),
    saveSessionImage("variant.light_gray", fakeBlob()),
    saveSessionImage("variant.dark_gray", fakeBlob()),
    saveSessionImage("variant.green", fakeBlob()),
    saveSessionImage("variant.pink", fakeBlob()),
    saveSessionImage("result.rgba", fakeBlob()),
    saveSessionImage("result.alpha", fakeBlob()),
  ]);
  useStore.setState({ run: { ...useStore.getState().run, phase: "idle", running: false, preWhiten: null, variants: [], result: null }, inputImage: null, hydrated: false });
}

describe("resume after restore materializes real pixels (encode no longer crashes)", () => {
  it("restored input is an EMPTY placeholder (the pre-fix state that crashed encode)", async () => {
    await seedFailedSessionWithInput();
    await useStore.getState().hydrate();
    await new Promise((r) => setTimeout(r, 20));
    const input = useStore.getState().inputImage!;
    // real dims (for canvas sizing) but ZERO pixels: codec.encode ->
    // new ImageData(emptyData, w, h) throws "The input data has zero elements".
    expect(input.width).toBe(512);
    expect(input.height).toBe(512);
    expect(input.data.length).toBe(0);
  });

  it("materializeRaster turns the restored input into a full-res, encodable image", async () => {
    await seedFailedSessionWithInput();
    await useStore.getState().hydrate();
    await new Promise((r) => setTimeout(r, 20));
    stubCanvasDecode();

    const input = useStore.getState().inputImage!;
    const full = await materializeRaster(input);
    // real pixels now present, sized to the decoded dimensions -> encodable
    expect(full!.data.length).toBe(full!.width * full!.height * 4);
    expect(full!.data.length).toBeGreaterThan(0);
    expect(full).not.toBe(input);
  });

  it("materializes every reused artifact of a completed session (prewhiten + variants)", async () => {
    await seedCompletedSession();
    await useStore.getState().hydrate();
    await new Promise((r) => setTimeout(r, 20));
    stubCanvasDecode();
    const st = useStore.getState();

    const pw = await materializeRaster(st.run.preWhiten!.image);
    expect(pw!.data.length).toBeGreaterThan(0);
    for (const v of st.run.variants) {
      const mv = await materializeRaster(v.image);
      expect(mv!.data.length).toBe(mv!.width * mv!.height * 4);
    }
  });
});
