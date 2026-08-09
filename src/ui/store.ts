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

const KEYS_LS = "phantomatte.keys";
const SETTINGS_LS = "phantomatte.settings";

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

// Sequential decode queue. Decoding N full-resolution images CONCURRENTLY on
// reload (input + pre-whiten + 4 variants + result rgba/alpha = up to 8) each
// allocates a big transient buffer (createImageBitmap + canvas + getImageData);
// doing them all at once OOM-crashed the tab on large real images. Run one at a
// time so peak memory stays ~one image, not eight.
let decodeChain: Promise<unknown> = Promise.resolve();
/** hydrate() runs exactly once per page load (guards StrictMode double-invoke). */
let hydrateStarted = false;
function loadImage(name: string): Promise<RasterImage | null> {
  const task = decodeChain.then(async () => {
    const blob = await loadSessionImage(name);
    if (!blob) return null;
    try {
      return await codec.decode(new Uint8Array(await blob.arrayBuffer()));
    } catch {
      return null;
    }
  });
  decodeChain = task.catch(() => {});
  return task;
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
  setKeys: (k: Keys) => void;
  clearKeys: () => void;
  setSettings: (fn: (s: PipelineSettings) => PipelineSettings) => void;
  setInputImage: (img: RasterImage | null) => void;
  startRun: () => void;
  /** re-enter `running` keeping existing artifacts (Resume after interrupt/fail). */
  resumeRun: () => void;
  applyEvent: (e: PipelineEvent) => void;
  resetRun: () => void;
  hydrate: () => Promise<void>;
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

function loadKeys(): Keys {
  try {
    return { openai: "", gemini: "", ...JSON.parse(localStorage.getItem(KEYS_LS) || "{}") };
  } catch {
    return { openai: "", gemini: "" };
  }
}
function loadSettings(): PipelineSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_LS);
    return raw ? { ...defaultSettings(), ...JSON.parse(raw) } : defaultSettings();
  } catch {
    return defaultSettings();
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

export const useStore = create<AppStore>((set, get) => ({
  keys: loadKeys(),
  hasKeys: !!(loadKeys().openai && loadKeys().gemini),
  settings: loadSettings(),
  inputImage: null,
  run: emptyRun(),
  locked: false,
  hydrated: false,

  setKeys: (k) => {
    localStorage.setItem(KEYS_LS, JSON.stringify(k));
    set({ keys: k, hasKeys: !!(k.openai && k.gemini) });
  },
  clearKeys: () => {
    localStorage.removeItem(KEYS_LS);
    set({ keys: { openai: "", gemini: "" }, hasKeys: false });
  },
  setSettings: (fn) => {
    const next = fn(get().settings);
    localStorage.setItem(SETTINGS_LS, JSON.stringify(next));
    set({ settings: next });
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
  resetRun: () => {
    // the ONLY path back to idle: clears the persisted session + unlocks levers.
    // Also re-arm hydrate so a subsequent programmatic hydrate() (and tests) can
    // run again — the StrictMode guard is only meant to dedupe the mount effect.
    hydrateStarted = false;
    void clearSession();
    set({ run: emptyRun(), locked: false });
  },
  hydrate: async () => {
    // Re-entrancy guard: React StrictMode (dev) double-invokes the mount effect,
    // so hydrate() would otherwise run twice concurrently — duplicating image
    // decodes on the shared decodeChain and firing redundant set() cascades. Run
    // exactly once per page load.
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

    // Phase 2: lazily decode + re-attach images WITHOUT blocking. Each arrives
    // independently; the store updates as they land.
    void loadImage(IMG_INPUT).then((img) => { if (img) set({ inputImage: img }); });
    if (m.preWhiten) {
      void loadImage(IMG_PREWHITEN).then((img) => {
        if (img) set((s) => ({ run: { ...s.run, preWhiten: { image: img, prompt: m.preWhiten!.prompt } } }));
      });
    }
    for (const v of m.variants) {
      void loadImage(imgVariant(v.target.key)).then((img) => {
        if (!img) return;
        set((s) => ({ run: { ...s.run, variants: s.run.variants.map((x) => x.target.key === v.target.key ? { ...x, image: img } : x) } }));
      });
    }
    if (m.hasResult) {
      void Promise.all([loadImage(IMG_RESULT_RGBA), loadImage(IMG_RESULT_ALPHA)]).then(([rgba, alpha]) => {
        if (rgba && alpha) {
          set((s) => ({ run: { ...s.run, result: { rgba, alpha, estimatedBackgrounds: s.run.estimatedBackgrounds ?? {}, classification: s.run.classification ?? DEFAULT_CLF, checkerPreview: null, bluePreview: null, fitErrorMap: null } } }));
        }
      });
    }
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
