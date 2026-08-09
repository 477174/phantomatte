// Run lifecycle: phase transitions, lever lock, reset clears session, and
// persistence hydrate across a simulated page reload.

import { describe, it, expect, beforeEach } from "vitest";
import { useStore } from "@/ui/store.ts";
import { defaultSettings } from "@/application/settings.ts";
import { loadSessionMeta, clearSession } from "@/adapters/outbound/sessionStore.ts";
import type { ExtractionResult, RasterImage } from "@/domain/models.ts";

const img = (): RasterImage => ({ width: 1, height: 1, channels: 3, data: new Uint8Array([1, 2, 3]) });
const result = (): ExtractionResult => ({
  rgba: img(), alpha: img(), estimatedBackgrounds: {},
  classification: { colorName: "azul", isGraphicDesign: false, isBackgroundASolidColor: true, hasTranslucidObject: false },
  checkerPreview: null, bluePreview: null, fitErrorMap: null,
});

beforeEach(async () => {
  localStorage.clear();
  await clearSession();
  useStore.setState({ settings: defaultSettings(), inputImage: null, run: useStore.getState().run, locked: false, hydrated: false });
  useStore.getState().resetRun();
});

describe("run lifecycle + session persistence", () => {
  it("idle → running locks levers; settled stays locked until reset", () => {
    const s = useStore.getState();
    s.setInputImage(img());
    expect(useStore.getState().locked).toBe(false);
    expect(useStore.getState().run.phase).toBe("idle");

    s.startRun();
    expect(useStore.getState().run.phase).toBe("running");
    expect(useStore.getState().locked).toBe(true);

    useStore.getState().applyEvent({ type: "PipelineCompleted", runId: "r", result: result() });
    expect(useStore.getState().run.phase).toBe("done");
    expect(useStore.getState().locked).toBe(true); // STILL locked after completion

    useStore.getState().resetRun();
    expect(useStore.getState().run.phase).toBe("idle");
    expect(useStore.getState().locked).toBe(false);
  });

  it("cannot swap the input image while locked", () => {
    const s = useStore.getState();
    s.setInputImage(img());
    s.startRun();
    const before = useStore.getState().inputImage;
    useStore.getState().setInputImage({ width: 9, height: 9, channels: 3, data: new Uint8Array(9 * 9 * 3) });
    expect(useStore.getState().inputImage).toBe(before); // unchanged
  });

  it("persists a running/settled session and clears it on reset", async () => {
    const s = useStore.getState();
    s.setInputImage(img());
    s.startRun();
    useStore.getState().applyEvent({ type: "PipelineCompleted", runId: "r", result: result() });
    // allow async saveSession to flush
    await new Promise((r) => setTimeout(r, 20));
    expect(await loadSessionMeta()).not.toBeNull();

    useStore.getState().resetRun();
    await new Promise((r) => setTimeout(r, 20));
    expect(await loadSessionMeta()).toBeNull();
  });

  it("hydrate restores a settled session (done stays locked)", async () => {
    const s = useStore.getState();
    s.setInputImage(img());
    s.startRun();
    useStore.getState().applyEvent({ type: "BranchSelected", runId: "r", branch: "A", effectiveColor: "azul", isDesign: false, reason: "x" });
    useStore.getState().applyEvent({ type: "PipelineCompleted", runId: "r", result: result() });
    await new Promise((r) => setTimeout(r, 20));

    // simulate reload: wipe in-memory state, then hydrate from IDB
    useStore.setState({ run: { ...useStore.getState().run, phase: "idle", running: false }, locked: false, inputImage: null, hydrated: false });
    await useStore.getState().hydrate();

    const st = useStore.getState();
    expect(st.hydrated).toBe(true);
    expect(st.run.phase).toBe("done");
    expect(st.locked).toBe(true);
    expect(st.run.branch).toBe("A");
    // NOTE: images round-trip via the canvas codec, which jsdom can't run, so
    // inputImage stays null here; the image-free META (phase/branch/lock) is the
    // reload contract and is verified above. Real-browser image restore is
    // covered by the e2e reload test.
  });

  it("hydrate marks an interrupted (still-running) session as failed", async () => {
    const s = useStore.getState();
    s.setInputImage(img());
    s.startRun();
    useStore.getState().applyEvent({ type: "ClassificationStarted", runId: "r" });
    await new Promise((r) => setTimeout(r, 20));

    useStore.setState({ run: { ...useStore.getState().run, phase: "idle", running: false }, locked: false, inputImage: null, hydrated: false });
    await useStore.getState().hydrate();

    const st = useStore.getState();
    expect(st.run.phase).toBe("failed");
    expect(st.run.error).toMatch(/interrupted/i);
    expect(st.locked).toBe(true);
  });

  it("canResume + resumeRun: settled-with-artifacts can resume, keeping artifacts", () => {
    const s = useStore.getState();
    s.setInputImage(img());
    s.startRun();
    useStore.getState().applyEvent({ type: "ClassificationCompleted", runId: "r", classification: { colorName: "azul", isGraphicDesign: false, isBackgroundASolidColor: true, hasTranslucidObject: false }, rawArguments: {}, prompt: "p" });
    useStore.getState().applyEvent({ type: "PipelineFailed", runId: "r", stage: "recolor", error: "boom" });

    expect(useStore.getState().run.phase).toBe("failed");
    expect(useStore.getState().canResume()).toBe(true);

    useStore.getState().resumeRun();
    const st = useStore.getState();
    expect(st.run.phase).toBe("running");
    expect(st.locked).toBe(true);
    expect(st.run.error).toBeNull();
    expect(st.run.classification?.colorName).toBe("azul"); // artifact kept
  });

  it("resume does NOT accumulate outputs: replayed variants replace, never stack", () => {
    const s = useStore.getState();
    s.setInputImage(img());
    s.startRun();
    const big = (): RasterImage => ({ width: 8, height: 8, channels: 4, data: new Uint8Array(8 * 8 * 4) });
    const T = [
      { key: "light_gray", hex: "#d8d8d8" },
      { key: "dark_gray", hex: "#2A2A2A" },
      { key: "green", hex: "#00b45a" },
      { key: "pink", hex: "#f26fb0" },
    ];
    useStore.getState().applyEvent({ type: "ClassificationCompleted", runId: "r", classification: { colorName: "branco", isGraphicDesign: true, isBackgroundASolidColor: true, hasTranslucidObject: false }, rawArguments: {}, prompt: "p" });
    useStore.getState().applyEvent({ type: "PreWhitenCompleted", runId: "r", image: big(), prompt: "pw" });
    // 2 of 4 recolors done, then interrupted at recolor
    useStore.getState().applyEvent({ type: "RecolorCompleted", runId: "r", target: T[0], image: big(), prompt: "a" });
    useStore.getState().applyEvent({ type: "RecolorCompleted", runId: "r", target: T[1], image: big(), prompt: "b" });
    useStore.getState().applyEvent({ type: "PipelineFailed", runId: "r", stage: "recolor", error: "boom" });
    expect(useStore.getState().run.variants).toHaveLength(2);

    // Resume: outputs cleared, then the use case REPLAYS all 4 (2 reused + 2 new)
    useStore.getState().resumeRun();
    expect(useStore.getState().run.variants).toHaveLength(0); // cleared, no stacking base
    expect(useStore.getState().run.preWhiten).toBeNull();

    // replay: prewhiten + all 4 recolors re-emitted
    useStore.getState().applyEvent({ type: "PreWhitenCompleted", runId: "r2", image: big(), prompt: "pw" });
    for (const t of T) useStore.getState().applyEvent({ type: "RecolorCompleted", runId: "r2", target: t, image: big(), prompt: t.key });
    // exactly 4 variants (not 6), one per key
    expect(useStore.getState().run.variants).toHaveLength(4);
    expect(new Set(useStore.getState().run.variants.map((v) => v.target.key)).size).toBe(4);

    // a duplicate re-emit of one key REPLACES, does not append
    useStore.getState().applyEvent({ type: "RecolorCompleted", runId: "r2", target: T[0], image: big(), prompt: "again" });
    expect(useStore.getState().run.variants).toHaveLength(4);
  });

  it("high-frequency SolveProgress does NOT hit persistence (no IDB flooding)", async () => {
    const s = useStore.getState();
    s.setInputImage(img());
    s.startRun();
    await new Promise((r) => setTimeout(r, 20));
    await clearSession(); // clear the startRun snapshot
    // fire many progress events like a real solve
    for (let i = 0; i <= 50; i++) useStore.getState().applyEvent({ type: "SolveProgress", runId: "r", fraction: i / 50 });
    await new Promise((r) => setTimeout(r, 20));
    // none of them should have written a session snapshot
    expect(await loadSessionMeta()).toBeNull();
    // but a milestone still persists
    useStore.getState().applyEvent({ type: "SolveCompleted", runId: "r", solveOutput: { rgba8: new Uint8Array(4), alpha: new Uint8Array(1), residual: new Float64Array(1), width: 1, height: 1, estimatedBackgrounds: {} } });
    await new Promise((r) => setTimeout(r, 20));
    expect(await loadSessionMeta()).not.toBeNull();
  });

  it("canResume is true on a settled run WITH an input image, even with no artifacts (Resume = re-run)", () => {
    const s = useStore.getState();
    s.setInputImage(img());
    s.startRun();
    useStore.getState().applyEvent({ type: "PipelineFailed", runId: "r", stage: "classification", error: "boom" });
    // failed before any step finished, but the input is present — resumable (restarts)
    expect(useStore.getState().canResume()).toBe(true);
  });

  it("canResume is false when the run is settled but there is NO input image", () => {
    const s = useStore.getState();
    s.setInputImage(img());
    s.startRun();
    useStore.getState().applyEvent({ type: "PipelineFailed", runId: "r", stage: "classification", error: "boom" });
    useStore.setState({ inputImage: null });
    expect(useStore.getState().canResume()).toBe(false);
  });

  it("frozen settings: forcing a branch is captured live and survives into the run", () => {
    const s = useStore.getState();
    s.setInputImage(img());
    s.setSettings((c) => ({ ...c, overrides: { ...c.overrides, forceBranch: "A" } }));
    expect(useStore.getState().settings.overrides.forceBranch).toBe("A");
    s.startRun();
    // the pipeline uses the same settings SSOT; forcing stays A (not overwritten)
    expect(useStore.getState().settings.overrides.forceBranch).toBe("A");
  });
});
