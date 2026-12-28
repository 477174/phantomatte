// Session-restore (hydration) via an OFF-MAIN-THREAD decoder: progress state,
// per-image labels, cancel, and no output accumulation. Uses a controllable fake
// decoder injected through setDecoderFactory so we can hold decodes and assert
// the store's loading/cancel behaviour deterministically.

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { useStore, setDecoderFactory } from "@/ui/store.ts";
import type { DecodedImage, ImageDecoderPort } from "@/adapters/outbound/workerDecodeClient.ts";
import { defaultSettings } from "@/application/settings.ts";
import { clearSession, saveSessionImage } from "@/adapters/outbound/sessionStore.ts";
import type { ExtractionResult, RasterImage } from "@/domain/models.ts";

// jsdom can't canvas-encode, so persist the image blobs DIRECTLY (the store's
// persistImage relies on canvas). A non-empty blob is all hydrate needs to reach
// the decoder.
const fakeBlob = () => new Blob([new Uint8Array([1, 2, 3, 4])], { type: "image/png" });

const img = (): RasterImage => ({ width: 2, height: 2, channels: 4, data: new Uint8Array(16).fill(9) });
const result = (): ExtractionResult => ({
  rgba: img(), alpha: img(), estimatedBackgrounds: {},
  classification: { colorName: "azul", isGraphicDesign: false, isBackgroundASolidColor: true, hasTranslucidObject: false },
  checkerPreview: null, bluePreview: null, fitErrorMap: null,
});

// A decoder whose every decode blocks on a gate we release manually, so tests
// control timing. Records how many decodes happened + whether disposed.
const fakeBitmap = () => ({ width: 4, height: 4, close() {} }) as unknown as ImageBitmap;

class GatedDecoder implements ImageDecoderPort {
  decodeCalls = 0;
  disposed = false;
  private releasers: Array<() => void> = [];
  private rejecters: Array<(e: unknown) => void> = [];
  decodeBlob(_blob: Blob, signal?: AbortSignal): Promise<DecodedImage> {
    this.decodeCalls++;
    return new Promise<DecodedImage>((resolve, reject) => {
      const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
      if (signal?.aborted) return onAbort();
      signal?.addEventListener("abort", onAbort, { once: true });
      this.releasers.push(() => resolve({ width: 4096, height: 4096, bitmap: fakeBitmap() }));
      this.rejecters.push(reject);
    });
  }
  /** release the next pending decode with a decoded image + display bitmap */
  releaseNext(): void { this.releasers.shift()?.(); }
  dispose(): void { this.disposed = true; this.rejecters.forEach((r) => r(new DOMException("Aborted", "AbortError"))); }
}

let gated: GatedDecoder;

beforeEach(async () => {
  localStorage.clear();
  await clearSession();
  useStore.setState({ settings: defaultSettings(), inputImage: null, locked: false, hydrated: false, hydration: { status: "idle", done: 0, total: 0, current: null } });
  useStore.getState().resetRun();
  gated = new GatedDecoder();
  setDecoderFactory(() => gated);
});
afterEach(() => {
  // restore default main-thread decoder factory
  setDecoderFactory(() => ({ decodeBlob: async () => ({ width: 2, height: 2, bitmap: null }), dispose() {} }));
});

// helper: persist a settled session (input + prewhiten + 4 variants + result)
async function seedSession() {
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
  await new Promise((r) => setTimeout(r, 40)); // let async meta persist land
  // directly seed the 8 image blobs (canvas-encode path is unavailable in jsdom)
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
  // simulate a fresh page: wipe in-memory to idle, keep IDB
  useStore.setState({ run: { ...useStore.getState().run, phase: "idle", running: false, preWhiten: null, variants: [], result: null }, inputImage: null, hydrated: false });
}

describe("hydration — off-thread decode with progress + cancel", () => {
  it("enters loading with a total and per-image current label", async () => {
    await seedSession();
    void useStore.getState().hydrate();
    await new Promise((r) => setTimeout(r, 20));
    const h = useStore.getState().hydration;
    expect(h.status).toBe("loading");
    // input + prewhiten + 4 variants + rgba + alpha = 8
    expect(h.total).toBe(8);
    expect(h.done).toBe(0);
    expect(h.current).toBe("input image");
  });

  it("advances progress as each image is decoded, one at a time", async () => {
    await seedSession();
    void useStore.getState().hydrate();
    await new Promise((r) => setTimeout(r, 40));
    expect(useStore.getState().hydration.done).toBe(0);
    expect(gated.decodeCalls).toBe(1); // sequential: only one in flight

    gated.releaseNext();
    await new Promise((r) => setTimeout(r, 40));
    expect(useStore.getState().hydration.done).toBe(1);
    expect(gated.decodeCalls).toBe(2); // next started only after previous done
  });

  it("Cancel aborts the restore, disposes the decoder, and drops to idle", async () => {
    await seedSession();
    void useStore.getState().hydrate();
    await new Promise((r) => setTimeout(r, 20));
    expect(useStore.getState().hydration.status).toBe("loading");

    useStore.getState().cancelHydration();
    await new Promise((r) => setTimeout(r, 10));
    const st = useStore.getState();
    expect(st.hydration.status).toBe("cancelled");
    expect(gated.disposed).toBe(true);
    expect(st.run.phase).toBe("idle");
    expect(st.inputImage).toBeNull();
  });

  it("finishes to idle hydration status once all images decode", async () => {
    await seedSession();
    void useStore.getState().hydrate();
    await new Promise((r) => setTimeout(r, 20));
    // release all 8
    for (let i = 0; i < 8; i++) { gated.releaseNext(); await new Promise((r) => setTimeout(r, 5)); }
    await new Promise((r) => setTimeout(r, 20));
    const h = useStore.getState().hydration;
    expect(h.status).toBe("idle");
    expect(h.done).toBe(8);
    expect(gated.disposed).toBe(true);
  });

  it("does NOT accumulate variants on restore (exactly 4, keyed)", async () => {
    await seedSession();
    void useStore.getState().hydrate();
    await new Promise((r) => setTimeout(r, 20));
    for (let i = 0; i < 8; i++) { gated.releaseNext(); await new Promise((r) => setTimeout(r, 5)); }
    await new Promise((r) => setTimeout(r, 20));
    const vs = useStore.getState().run.variants;
    expect(vs).toHaveLength(4);
    expect(new Set(vs.map((v) => v.target.key)).size).toBe(4);
  });

  it("restored images retain NO full-res pixels (empty data), only real dimensions", async () => {
    await seedSession();
    void useStore.getState().hydrate();
    await new Promise((r) => setTimeout(r, 20));
    for (let i = 0; i < 8; i++) { gated.releaseNext(); await new Promise((r) => setTimeout(r, 5)); }
    await new Promise((r) => setTimeout(r, 20));
    const st = useStore.getState();
    // input + preWhiten + variants + result must all be lightweight placeholders:
    // real dimensions (from the decoder) but a ZERO-length pixel buffer.
    const imgs: RasterImage[] = [
      st.inputImage!,
      st.run.preWhiten!.image,
      ...st.run.variants.map((v) => v.image),
      st.run.result!.rgba,
      st.run.result!.alpha,
    ];
    for (const im of imgs) {
      expect(im.width).toBe(4096);
      expect(im.height).toBe(4096);
      expect(im.data.length).toBe(0); // NO ~67MB RGBA retained
    }
  });
});
