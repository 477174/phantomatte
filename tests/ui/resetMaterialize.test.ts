// Regression test for the Reset->Run "zero elements" crash.
//
// Reproduced at runtime: after a session is RESTORED, `inputImage` is a
// lightweight placeholder (real dims, EMPTY pixel buffer) whose only pixel source
// is the persisted PNG blob in IndexedDB. `resetRun()` calls `clearSession()`,
// which DELETES that blob, but keeps the empty placeholder in memory. The next
// Run then encodes an empty buffer -> `new ImageData(emptyData, w, h)` throws
// "The input data has zero elements" -> "PipelineFailed · solve: encode failed".
//
// Fix: resetRun materializes a restored (empty) input to full-resolution RGBA in
// memory BEFORE clearing the session, so a subsequent Run has real, encodable
// pixels. This test drives the real store: restore a session (empty placeholder
// input backed by a blob), reset, and assert the input now carries full-res
// pixels AND that its backing blob was cleared.

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { useStore, setDecoderFactory } from "@/ui/store.ts";
import type { DecodedImage, ImageDecoderPort } from "@/adapters/outbound/workerDecodeClient.ts";
import { defaultSettings } from "@/application/settings.ts";
import { clearSession, saveSessionImage, loadSessionImage } from "@/adapters/outbound/sessionStore.ts";
import type { ExtractionResult, RasterImage } from "@/domain/models.ts";

const fakeBlob = () => new Blob([new Uint8Array([1, 2, 3, 4])], { type: "image/png" });
const img = (): RasterImage => ({ width: 2, height: 2, channels: 4, data: new Uint8Array(16).fill(9) });
const result = (): ExtractionResult => ({
  rgba: img(), alpha: img(), estimatedBackgrounds: {},
  classification: { colorName: "azul", isGraphicDesign: false, isBackgroundASolidColor: true, hasTranslucidObject: false },
  checkerPreview: null, bluePreview: null, fitErrorMap: null,
});
const fakeBitmap = (w: number, h: number) => ({ width: w, height: h, close() {} }) as unknown as ImageBitmap;

// Decoder that returns real DIMENSIONS + a display bitmap but NO full-res buffer,
// exactly like the production worker — so restored images are empty placeholders.
class DimsDecoder implements ImageDecoderPort {
  disposed = false;
  async decodeBlob(_blob: Blob, _signal?: AbortSignal): Promise<DecodedImage> {
    return { width: 2048, height: 2048, bitmap: fakeBitmap(256, 256) };
  }
  dispose(): void { this.disposed = true; }
}

// codec.decode (used inside materializeRaster) needs canvas APIs jsdom lacks;
// stub them to yield a full-res RGBA buffer of the decoded dimensions.
function stubCanvasDecode() {
  (globalThis as unknown as { createImageBitmap: unknown }).createImageBitmap = vi.fn(async () => fakeBitmap(2048, 2048));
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
  await useStore.getState().resetRun();
  setDecoderFactory(() => new DimsDecoder());
});
afterEach(() => {
  vi.restoreAllMocks();
  setDecoderFactory(() => ({ decodeBlob: async () => ({ width: 2, height: 2, bitmap: null }), dispose() {} }));
});

// Seed a COMPLETED session + persist the input blob, then wipe memory so hydrate
// rebuilds `inputImage` from IDB as an empty placeholder — mirrors the repro.
async function restoreSessionWithEmptyInput() {
  const s = useStore.getState();
  s.setInputImage(img());
  s.startRun();
  useStore.getState().applyEvent({ type: "ClassificationCompleted", runId: "r", classification: result().classification, rawArguments: {}, prompt: "p" });
  useStore.getState().applyEvent({ type: "PipelineCompleted", runId: "r", result: result() });
  await new Promise((r) => setTimeout(r, 40));
  await saveSessionImage("input", fakeBlob());
  useStore.setState({ inputImage: null, hydrated: false });
  await useStore.getState().hydrate();
  await new Promise((r) => setTimeout(r, 20));
}

describe("resetRun materializes a restored input before clearing its blob", () => {
  it("restored input starts as an EMPTY placeholder backed by a persisted blob", async () => {
    await restoreSessionWithEmptyInput();
    const input = useStore.getState().inputImage!;
    expect(input.width).toBe(2048);
    expect(input.height).toBe(2048);
    expect(input.data.length).toBe(0); // no pixels in memory
    expect(await loadSessionImage("input")).not.toBeNull(); // pixels live in the blob
  });

  it("after reset the input carries full-res pixels (encodable) and is idle/unlocked", async () => {
    await restoreSessionWithEmptyInput();
    stubCanvasDecode();

    await useStore.getState().resetRun();

    const st = useStore.getState();
    expect(st.run.phase).toBe("idle");
    expect(st.locked).toBe(false);
    const input = st.inputImage!;
    // the fix: real pixels now in memory, sized to the decoded dimensions
    expect(input.data.length).toBe(input.width * input.height * 4);
    expect(input.data.length).toBeGreaterThan(0);
  });

  it("reset still clears the persisted session blob (no leak) after materializing", async () => {
    await restoreSessionWithEmptyInput();
    stubCanvasDecode();

    await useStore.getState().resetRun();
    await new Promise((r) => setTimeout(r, 20));
    // the blob is deleted, but the in-memory input already holds the pixels
    expect(await loadSessionImage("input")).toBeNull();
    expect(useStore.getState().inputImage!.data.length).toBeGreaterThan(0);
  });

  it("a LIVE (non-empty) input is left untouched by reset (no needless decode)", async () => {
    const live: RasterImage = { width: 4, height: 4, channels: 4, data: new Uint8Array(4 * 4 * 4).fill(7) };
    useStore.getState().setInputImage(live);
    useStore.getState().startRun();
    stubCanvasDecode();

    await useStore.getState().resetRun();

    expect(useStore.getState().inputImage).toBe(live); // same reference
    expect(globalThis.createImageBitmap).not.toHaveBeenCalled();
  });

  it("reset with no input image does not throw", async () => {
    useStore.setState({ inputImage: null });
    await expect(useStore.getState().resetRun()).resolves.toBeUndefined();
    expect(useStore.getState().run.phase).toBe("idle");
  });
});
