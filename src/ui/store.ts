// Zustand store — app state + BYOK keys + flow-builder settings + live run state
// driven by the EventBus.

import { create } from "zustand";
import type { PipelineEvent, Stage } from "@/events/events.ts";
import type { EventBusPort } from "@/events/eventBus.ts";
import { defaultSettings, type PipelineSettings } from "@/application/settings.ts";
import type { ColorClassification, ColorTarget, ExtractionResult, RasterImage } from "@/domain/models.ts";
import type { Branch } from "@/domain/pipeline.ts";
import type { CallUsage } from "@/domain/pricing.ts";
import {
  saveSessionMeta,
  loadSessionMeta,
  saveSessionImage,
  loadSessionImage,
  clearSession,
} from "@/adapters/outbound/sessionStore.ts";
import { CanvasCodec } from "@/adapters/outbound/canvasCodec.ts";
import { blobToBytes } from "@/adapters/outbound/blob.ts";
import { WorkerDecodeClient, type ImageDecoderPort } from "@/adapters/outbound/workerDecodeClient.ts";
import { registerDisplayBitmap, registerDownloadBlob, getDownloadBlobProvider, getDisplayBitmap } from "@/ui/lib/raster.ts";

const KEYS_LS = "phantomatte.keys";
const SETTINGS_LS = "phantomatte.settings";

/**
 * Session-restore (hydration) status, surfaced so the UI can show a loading
 * dialog with progress + a Cancel button. Decoding runs in a Web Worker so this
 * status updates and the Cancel button stay responsive (the main thread is not
 * blocked). `idle` = nothing to restore / done; `loading` = decoding persisted
 * images; `cancelled` = user aborted the restore.
 */
export interface HydrationState {
  status: "idle" | "loading" | "cancelled";
  /** images decoded so far / total to decode this restore */
  done: number;
  total: number;
  /** human label of the artifact currently being restored (for the dialog) */
  current: string | null;
}

/**
 * Run lifecycle. Only `idle` allows editing levers / picking an image / Running.
 * `running` locks everything and shows Cancel. `done`/`failed`/`cancelled` are
 * SETTLED: still fully locked — the user must Reset (which clears the session)
 * to edit again and "Run pipeline again".
 */
export type RunPhase = "idle" | "running" | "done" | "failed" | "cancelled";

export interface Keys {
  openai: string;
  gemini: string;
  typesafe: string;
}

export interface StageLog {
  type: string;
  at: number;
  detail?: string;
}

interface RunState {
  phase: RunPhase;
  running: boolean;
  cancelled: boolean;
  failedStage: Stage | null;
  error: string | null;
  classification: (ColorClassification & { rawArguments?: unknown; prompt?: string }) | null;
  branch: Branch | null;
  branchReason: string | null;
  preWhiten: { image: RasterImage; prompt: string } | null;
  variants: Array<{ target: ColorTarget; image: RasterImage; prompt: string }>;
  solveFraction: number;
  estimatedBackgrounds: Record<string, [number, number, number]> | null;
  result: ExtractionResult | null;
  events: StageLog[];
  usage: CallUsage[];
  classifyStarted: boolean;
  preWhitenStarted: boolean;
  solveStarted: boolean;
}

const emptyRun = (): RunState => ({
  phase: "idle",
  running: false,
  cancelled: false,
  failedStage: null,
  error: null,
  classification: null,
  branch: null,
  branchReason: null,
  preWhiten: null,
  variants: [],
  solveFraction: 0,
  estimatedBackgrounds: null,
  result: null,
  events: [],
  usage: [],
  classifyStarted: false,
  preWhitenStarted: false,
  solveStarted: false,
});

/** Persisted session, IMAGE-FREE. Images are stored separately as PNG Blobs
 * (keyed by the names below) and lazily re-attached on reload, so neither the
 * frequent milestone writes nor the reload read ever clone big buffers on the
 * main thread. */
interface SessionMeta {
  run: Omit<RunState, "preWhiten" | "variants" | "result"> & {
    // image buffers stripped; keep the non-image metadata so the UI can render
    preWhiten: { prompt: string } | null;
    variants: Array<{ target: ColorTarget; prompt: string }>;
    hasResult: boolean;
  };
  frozenSettings: PipelineSettings;
  hasInput: boolean;
}

// stable image keys within a session
const IMG_INPUT = "input";
const IMG_PREWHITEN = "prewhiten";
const IMG_RESULT_RGBA = "result.rgba";
const IMG_RESULT_ALPHA = "result.alpha";
const imgVariant = (key: string) => `variant.${key}`;

const codec = new CanvasCodec();

/** Fire-and-forget encode an image to a PNG Blob and persist it (off the hot
 * path; encode is async and yields to the event loop). */
function persistImage(name: string, img: RasterImage | null | undefined): void {
  if (!img) return;
  void codec.encode(img).then((blob) => saveSessionImage(name, blob)).catch(() => {});
}

// Pre-encoded input blob, kept in memory the moment an image is selected so a
// run/resume can persist it WITHOUT racing the async PNG encode. Without this, a
// reload immediately after clicking Run lost the input entirely (nothing to
// resume from).
let stagedInputBlob: Blob | null = null;
function stageInput(img: RasterImage | null): void {
  stagedInputBlob = null;
  if (!img) return;
  void codec.encode(img).then((blob) => { stagedInputBlob = blob; }).catch(() => {});
}

// Off-main-thread image decoding. Restoring a session decodes up to 8 full-res
// PNGs (input + pre-whiten + 4 variants + result rgba/alpha); on the main thread
// each createImageBitmap+getImageData+copy is a ~0.5-1s SYNCHRONOUS block, which
// froze the UI (and any Cancel button) during load. The decode worker runs them
// off-thread so the main loop — and the loading dialog's Cancel — stay live.
//
// The decoder is injectable so tests can stub the worker; production wires a real
// module worker via setDecoderFactory() from the composition root.
let decoderFactory: () => ImageDecoderPort = () => new WorkerDecodeClient(null, codec);
export function setDecoderFactory(f: () => ImageDecoderPort): void {
  decoderFactory = f;
}

/** hydrate() runs exactly once per page load (guards StrictMode double-invoke). */
let hydrateStarted = false;
/** active decoder + abort controller for the current restore (so Cancel works). */
let activeDecoder: ImageDecoderPort | null = null;
let hydrateAbort: AbortController | null = null;

/** shared empty pixel buffer for restored placeholders (no per-image allocation). */
const EMPTY_PIXELS = new Uint8Array(0);

// A restored image is a LIGHTWEIGHT placeholder: real width/height (for canvas
// sizing + merged-slice layout) but an EMPTY pixel buffer, so we never retain
// full-res RGBA in memory during restore. Preview paints the registered display
// bitmap; downloads pull the original PNG blob from IndexedDB on demand.
function placeholderRaster(width: number, height: number): RasterImage {
  return { width, height, channels: 4, data: EMPTY_PIXELS };
}

// Materialize a RESTORED placeholder (real dims, EMPTY pixel buffer) back into a
// full-resolution RasterImage by decoding its persisted PNG blob. Restored images
// keep no full-res pixels in memory (the ~500MB heap fix), but the pipeline needs
// REAL pixels the moment it must (re)run a stage that encodes the image — classify
// / pre-whiten / recolor all do `codec.encode(image)`, which builds
// `new ImageData(image.data, w, h)` and throws "The input data has zero elements"
// on an empty buffer. That was the resume crash. Any image already carrying pixels
// (a live, in-memory image) is returned unchanged. The materialized copy re-carries
// the original's display bitmap + download-blob provider so previews/downloads keep
// working. Only called on the cold resume/run path, so the transient full-res
// buffer is created once, on demand, and not retained across restore.
export async function materializeRaster(img: RasterImage | null | undefined): Promise<RasterImage | null> {
  if (!img) return null;
  if (img.data.length > 0) return img; // already has real pixels
  const provider = getDownloadBlobProvider(img);
  if (!provider) return img; // nothing to decode from — leave as-is
  const blob = await provider();
  if (!blob) return img;
  const bytes = await blobToBytes(blob);
  const full = await codec.decode(bytes); // full-resolution RGBA
  const bmp = getDisplayBitmap(img);
  if (bmp) registerDisplayBitmap(full, bmp);
  registerDownloadBlob(full, provider);
  return full;
}

async function loadImage(decoder: ImageDecoderPort, name: string, signal: AbortSignal): Promise<RasterImage | null> {
  const blob = await loadSessionImage(name);
  if (!blob) return null;
  try {
    const { width, height, bitmap } = await decoder.decodeBlob(blob, signal);
    const image = placeholderRaster(width, height);
    // display: blit the small bitmap (cheap, off the retention path)
    if (bitmap) registerDisplayBitmap(image, bitmap);
    // download: fetch the full-res PNG straight from IndexedDB, no decode/retain
    registerDownloadBlob(image, () => loadSessionImage(name));
    return image;
  } catch {
    return null; // AbortError or decode failure → leave placeholder
  }
}

interface AppStore {
  keys: Keys;
  hasKeys: boolean;
  settings: PipelineSettings;
  inputImage: RasterImage | null;
  run: RunState;
  /** true while the run is running OR settled — no lever may be edited */
  locked: boolean;
  /** set once on mount after attempting to restore a persisted session */
  hydrated: boolean;
  /** live status of the session-restore image decode (drives the loading dialog) */
  hydration: HydrationState;
  setKeys: (k: Keys) => void;
  clearKeys: () => void;
  setSettings: (fn: (s: PipelineSettings) => PipelineSettings) => void;
  setInputImage: (img: RasterImage | null) => void;
  startRun: () => void;
  /** re-enter `running` keeping existing artifacts (Resume after interrupt/fail). */
  resumeRun: () => void;
  applyEvent: (e: PipelineEvent) => void;
  /** Back to idle. Async: materializes a restored (empty) input to full-res
   * BEFORE clearing the session, so a subsequent Run has real pixels to encode. */
  resetRun: () => Promise<void>;
  hydrate: () => Promise<void>;
  /** abort the in-flight session restore and drop to a clean idle app. */
  cancelHydration: () => void;
  /** true when the run is settled/interrupted but has partial artifacts to resume from. */
  canResume: () => boolean;
}

const isLocked = (p: RunPhase): boolean => p !== "idle";

// tiny 1x1 stand-in used for a hydrated variant until its real image decodes
const PLACEHOLDER_IMG: RasterImage = { width: 1, height: 1, channels: 4, data: new Uint8Array([0, 0, 0, 0]) };
const DEFAULT_CLF: ColorClassification = { colorName: "", isGraphicDesign: false, isBackgroundASolidColor: false, hasTranslucidObject: false };

/** Events worth a session snapshot (artifact-producing or phase-changing). All
 * others — SolveProgress, RecolorStarted, PreviewRendered, ProviderRetry — are
 * skipped so we don't hammer IndexedDB with full-image writes. */
const PERSIST_EVENTS = new Set<PipelineEvent["type"]>([
  "ClassificationCompleted",
  "BranchSelected",
  "PreWhitenCompleted",
  "RecolorCompleted",
  "SolveCompleted",
  "PipelineCompleted",
  "PipelineFailed",
  "PipelineCancelled",
]);

export function hasRequiredKeys(keys: Keys, settings: PipelineSettings): boolean {
  if (!keys.gemini) return false;
  if (settings.providers?.colorNamer === "openai" && !keys.openai) return false;
  if (settings.providers?.flagDecider === "typesafe-jev" && !keys.typesafe) return false;
  return true;
}

function loadKeys(): Keys {
  try {
    return { openai: "", gemini: "", typesafe: "", ...JSON.parse(localStorage.getItem(KEYS_LS) || "{}") };
  } catch {
    return { openai: "", gemini: "", typesafe: "" };
  }
}
function loadSettings(): PipelineSettings {
  const defaults = defaultSettings();
  try {
    const raw = localStorage.getItem(SETTINGS_LS);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<PipelineSettings>;
    return {
      ...defaults,
      ...parsed,
      providers: {
        ...defaults.providers,
        ...(parsed.providers ?? {}),
      },
    };
  } catch {
    return defaults;
  }
}

/** Persist the IMAGE-FREE run meta (tiny, safe on the hot path). Never clones
 * image buffers — images are saved separately via persistImage(). */
function persist(state: Pick<AppStore, "run" | "settings" | "inputImage">): void {
  if (state.run.phase === "idle") {
    void clearSession();
    return;
  }
  const { preWhiten, variants, result, ...rest } = state.run;
  const meta: SessionMeta = {
    run: {
      ...rest,
      preWhiten: preWhiten ? { prompt: preWhiten.prompt } : null,
      variants: variants.map((v) => ({ target: v.target, prompt: v.prompt })),
      hasResult: !!result,
    },
    frozenSettings: state.settings,
    hasInput: !!state.inputImage,
  };
  void saveSessionMeta(meta);
}

const initialKeys = loadKeys();
const initialSettings = loadSettings();

export const useStore = create<AppStore>((set, get) => ({
  keys: initialKeys,
  hasKeys: hasRequiredKeys(initialKeys, initialSettings),
  settings: initialSettings,
  inputImage: null,
  run: emptyRun(),
  locked: false,
  hydrated: false,
  hydration: { status: "idle", done: 0, total: 0, current: null },

  setKeys: (k) => {
    const normalized: Keys = { openai: k.openai ?? "", gemini: k.gemini ?? "", typesafe: k.typesafe ?? "" };
    localStorage.setItem(KEYS_LS, JSON.stringify(normalized));
    set({ keys: normalized, hasKeys: hasRequiredKeys(normalized, get().settings) });
  },
  clearKeys: () => {
    localStorage.removeItem(KEYS_LS);
    set({ keys: { openai: "", gemini: "", typesafe: "" }, hasKeys: false });
  },
  setSettings: (fn) => {
    const next = fn(get().settings);
    localStorage.setItem(SETTINGS_LS, JSON.stringify(next));
    set({ settings: next, hasKeys: hasRequiredKeys(get().keys, next) });
  },
  setInputImage: (img) => {
    if (get().locked) return; // cannot swap the image mid/after a run until reset
    stageInput(img); // begin encoding the input NOW so Run/Resume can persist it
    set({ inputImage: img, run: emptyRun(), locked: false });
  },
  startRun: () => {
    const run: RunState = { ...emptyRun(), phase: "running", running: true };
    set({ run, locked: true });
    // Persist the input image durably at run start. Prefer the pre-encoded blob
    // (staged when the image was selected) so an immediate reload still has the
    // input to resume/re-run from; fall back to encoding now.
    if (stagedInputBlob) void saveSessionImage(IMG_INPUT, stagedInputBlob);
    else persistImage(IMG_INPUT, get().inputImage);
    persist(get());
  },
  resumeRun: () => {
    // The use case REPLAYS the whole pipeline, re-emitting PreWhitenCompleted /
    // RecolorCompleted for BOTH reused and freshly-generated artifacts. So we
    // must clear the live output collections here — otherwise those re-emitted
    // events accumulate ON TOP of the restored ones (duplicate/again-generated
    // variants). The artifacts needed for reuse were already captured into the
    // ResumeState by useRunner BEFORE this runs, so clearing here is safe.
    const prev = get().run;
    const run: RunState = {
      ...prev,
      phase: "running",
      running: true,
      cancelled: false,
      failedStage: null,
      error: null,
      // reset ALL outputs so the replay rebuilds them cleanly (no accumulation)
      preWhiten: null,
      variants: [],
      result: null,
      estimatedBackgrounds: null,
      usage: [],
      events: [],
      solveFraction: 0,
      classifyStarted: false,
      preWhitenStarted: false,
      solveStarted: false,
    };
    set({ run, locked: true });
    persist(get());
  },
  canResume: () => {
    const st = get();
    const r = st.run;
    const settled = r.phase === "failed" || r.phase === "cancelled";
    // Resumable whenever the run is settled/interrupted and there is an input
    // image to run: completed stages (classification/pre-whiten/variants) are
    // reused if present, and if none were reached yet Resume simply restarts the
    // pipeline from the input (nothing was billed, so there is nothing to lose).
    return settled && !!st.inputImage;
  },
  cancelHydration: () => {
    // Abort the in-flight restore: signal pending decodes, dispose the worker,
    // clear the persisted session, and drop to a clean idle app. Because decoding
    // runs off the main thread, this handler runs immediately when clicked.
    hydrateAbort?.abort();
    activeDecoder?.dispose();
    activeDecoder = null;
    hydrateAbort = null;
    void clearSession();
    set({
      run: emptyRun(),
      inputImage: null,
      locked: false,
      hydrated: true,
      hydration: { status: "cancelled", done: 0, total: 0, current: null },
    });
  },
  resetRun: async () => {
    // the ONLY path back to idle: clears the persisted session + unlocks levers.
    // Also re-arm hydrate so a subsequent programmatic hydrate() (and tests) can
    // run again — the StrictMode guard is only meant to dedupe the mount effect.
    hydrateStarted = false;
    hydrateAbort?.abort();
    activeDecoder?.dispose();
    activeDecoder = null;
    hydrateAbort = null;
    // Unlock + go idle IMMEDIATELY so the UI responds instantly.
    set({ run: emptyRun(), locked: false, hydration: { status: "idle", done: 0, total: 0, current: null } });
    // A RESTORED input is an EMPTY placeholder whose ONLY pixel source is the
    // persisted PNG blob in IndexedDB. clearSession() deletes that blob, so we
    // MUST materialize the input to full-res RGBA in memory FIRST — otherwise the
    // next Run encodes an empty buffer -> new ImageData(emptyData, w, h) ->
    // "The input data has zero elements". Live (non-empty) inputs pass through
    // unchanged (no decode). Only THEN clear the session (deletes the blob).
    const current = get().inputImage;
    if (current && current.data.length === 0) {
      const full = await materializeRaster(current);
      // guard against a concurrent input swap while decoding
      if (full && full !== current && get().inputImage === current) set({ inputImage: full });
    }
    void clearSession();
  },
  hydrate: async () => {
    // Re-entrancy guard: React StrictMode (dev) double-invokes the mount effect,
    // so hydrate() would otherwise run twice concurrently — duplicating image
    // decodes and firing redundant set() cascades. Run exactly once per page load.
    if (hydrateStarted) return;
    hydrateStarted = true;
    // Phase 1: load the IMAGE-FREE meta and paint immediately. No big buffers are
    // touched here, so the UI is interactive right away.
    // Guard: if the IndexedDB open ever blocks/rejects (e.g. a lingering
    // connection from another tab during a version upgrade), NEVER leave the app
    // stuck on "loading" — race the meta load against a short timeout and always
    // mark hydrated so the UI renders (empty session at worst).
    const meta = await Promise.race([
      loadSessionMeta<SessionMeta>().catch(() => null),
      new Promise<null>((r) => setTimeout(() => r(null), 3000)),
    ]);
    if (!meta || !meta.run || meta.run.phase === "idle") {
      set({ hydrated: true });
      return;
    }
    const m = meta.run;
    const interrupted = m.phase === "running";
    const run: RunState = {
      ...m,
      // images are null for now; filled in async below
      preWhiten: null,
      variants: m.variants.map((v) => ({ target: v.target, prompt: v.prompt, image: PLACEHOLDER_IMG })),
      result: null,
      phase: interrupted ? "failed" : m.phase,
      running: false,
      error: interrupted ? m.error ?? "interrupted by page reload" : m.error,
      failedStage: interrupted ? m.failedStage ?? ("solve" as Stage) : m.failedStage,
    };
    set({ run, settings: meta.frozenSettings, inputImage: null, locked: isLocked(run.phase), hydrated: true });

    // Phase 2: decode + re-attach the persisted images OFF the main thread, one
    // at a time, updating hydration progress so the loading dialog can show what
    // is being restored and offer a working Cancel. Build the work list first so
    // we know the total up-front.
    type Job = { label: string; name: string; apply: (img: RasterImage) => void };
    const jobs: Job[] = [];
    jobs.push({ label: "input image", name: IMG_INPUT, apply: (img) => set({ inputImage: img }) });
    if (m.preWhiten) {
      jobs.push({ label: "pre-whitened image", name: IMG_PREWHITEN, apply: (img) => set((s) => ({ run: { ...s.run, preWhiten: { image: img, prompt: m.preWhiten!.prompt } } })) });
    }
    for (const v of m.variants) {
      jobs.push({ label: `recolor · ${v.target.key}`, name: imgVariant(v.target.key), apply: (img) => set((s) => ({ run: { ...s.run, variants: s.run.variants.map((x) => x.target.key === v.target.key ? { ...x, image: img } : x) } })) });
    }
    if (m.hasResult) {
      jobs.push({ label: "final matte (RGBA)", name: IMG_RESULT_RGBA, apply: (rgba) => set((s) => ({ run: { ...s.run, result: { rgba, alpha: s.run.result?.alpha ?? rgba, estimatedBackgrounds: s.run.estimatedBackgrounds ?? {}, classification: s.run.classification ?? DEFAULT_CLF, checkerPreview: null, bluePreview: null, fitErrorMap: null } } })) });
      jobs.push({ label: "final matte (alpha)", name: IMG_RESULT_ALPHA, apply: (alpha) => set((s) => ({ run: { ...s.run, result: s.run.result ? { ...s.run.result, alpha } : { rgba: alpha, alpha, estimatedBackgrounds: s.run.estimatedBackgrounds ?? {}, classification: s.run.classification ?? DEFAULT_CLF, checkerPreview: null, bluePreview: null, fitErrorMap: null } } })) });
    }

    const decoder = decoderFactory();
    const abort = new AbortController();
    activeDecoder = decoder;
    hydrateAbort = abort;
    set({ hydration: { status: "loading", done: 0, total: jobs.length, current: jobs[0]?.label ?? null } });

    for (let i = 0; i < jobs.length; i++) {
      if (abort.signal.aborted) return; // cancelled: cancelHydration already reset state
      const job = jobs[i];
      set((s) => ({ hydration: { ...s.hydration, current: job.label } }));
      const img = await loadImage(decoder, job.name, abort.signal);
      if (abort.signal.aborted) return;
      if (img) job.apply(img);
      set((s) => ({ hydration: { ...s.hydration, done: i + 1 } }));
    }

    // finished normally
    decoder.dispose();
    if (activeDecoder === decoder) activeDecoder = null;
    if (hydrateAbort === abort) hydrateAbort = null;
    set({ hydration: { status: "idle", done: jobs.length, total: jobs.length, current: null } });
  },

  applyEvent: (e) =>
    set((state) => {
      const run = { ...state.run, events: [...state.run.events, { type: e.type, at: Date.now(), detail: describe(e) }] };
      switch (e.type) {
        case "ClassificationStarted":
          run.classifyStarted = true;
          break;
        case "ClassificationCompleted":
          run.classification = { ...e.classification, rawArguments: e.rawArguments, prompt: e.prompt };
          break;
        case "PreWhitenStarted":
          run.preWhitenStarted = true;
          break;
        case "SolveStarted":
          run.solveStarted = true;
          break;
        case "CallUsage":
          run.usage = [...run.usage, e.usage];
          break;
        case "BranchSelected":
          run.branch = e.branch;
          run.branchReason = e.reason;
          break;
        case "PreWhitenCompleted":
          run.preWhiten = { image: e.image, prompt: e.prompt };
          persistImage(IMG_PREWHITEN, e.image);
          break;
        case "RecolorCompleted": {
          // upsert by target key so a re-emit (e.g. on Resume replay) REPLACES
          // the existing variant instead of appending a duplicate
          const entry = { target: e.target, image: e.image, prompt: e.prompt };
          const idx = run.variants.findIndex((v) => v.target.key === e.target.key);
          run.variants = idx >= 0
            ? run.variants.map((v, i) => (i === idx ? entry : v))
            : [...run.variants, entry];
          persistImage(imgVariant(e.target.key), e.image);
          break;
        }
        case "SolveProgress":
          run.solveFraction = e.fraction;
          break;
        case "SolveCompleted":
          run.estimatedBackgrounds = e.solveOutput.estimatedBackgrounds;
          break;
        case "PipelineCompleted":
          run.result = e.result;
          run.running = false;
          run.phase = "done";
          persistImage(IMG_RESULT_RGBA, e.result.rgba);
          persistImage(IMG_RESULT_ALPHA, e.result.alpha);
          break;
        case "PipelineFailed":
          run.failedStage = e.stage;
          run.error = e.error;
          run.running = false;
          run.phase = "failed";
          break;
        case "PipelineCancelled":
          run.cancelled = true;
          run.running = false;
          run.phase = "cancelled";
          break;
      }
      // Persist ONLY on milestone events. Persisting on every event (esp. the
      // high-frequency SolveProgress, which fires many times/second) would
      // structured-clone the whole run — every image — into IndexedDB hundreds of
      // times and freeze the app. solveFraction is ephemeral and not restored.
      const next = { run, locked: isLocked(run.phase) };
      if (PERSIST_EVENTS.has(e.type)) {
        persist({ run, settings: state.settings, inputImage: state.inputImage });
      }
      return next;
    }),
}));

function describe(e: PipelineEvent): string | undefined {
  switch (e.type) {
    case "BranchSelected":
      return `${e.branch}: ${e.reason}`;
    case "RecolorStarted":
      return e.target.key;
    case "ProviderRetry":
      return `${e.stage} attempt ${e.attempt} (${e.reason})`;
    case "PipelineFailed":
      return `${e.stage}: ${e.error}`;
    default:
      return undefined;
  }
}

/** Wire a bus to the store (call once per run). */
export function subscribeBus(bus: EventBusPort): () => void {
  return bus.on("*", (e) => useStore.getState().applyEvent(e));
}
