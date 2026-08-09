// Zustand store — app state + BYOK keys + flow-builder settings + live run state
// driven by the EventBus.

import { create } from "zustand";
import type { PipelineEvent, Stage } from "@/events/events.ts";
import type { EventBusPort } from "@/events/eventBus.ts";
import { defaultSettings, type PipelineSettings } from "@/application/settings.ts";
import type { ColorClassification, ColorTarget, ExtractionResult, RasterImage } from "@/domain/models.ts";
import type { Branch } from "@/domain/pipeline.ts";
import type { CallUsage } from "@/domain/pricing.ts";
import { saveSession, loadSession, clearSession } from "@/adapters/outbound/sessionStore.ts";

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

/** Everything needed to restore a session verbatim after a page reload. */
interface SessionSnapshot {
  run: RunState;
  /** the levers FROZEN at run start (what the pipeline is actually using) */
  frozenSettings: PipelineSettings;
  inputImage: RasterImage | null;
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

/** Persist the current session (fire-and-forget; never blocks the run). */
function persist(state: Pick<AppStore, "run" | "settings" | "inputImage">): void {
  if (state.run.phase === "idle") {
    void clearSession();
    return;
  }
  const snapshot: SessionSnapshot = {
    run: state.run,
    frozenSettings: state.settings,
    inputImage: state.inputImage,
  };
  void saveSession(snapshot);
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
    set({ inputImage: img, run: emptyRun(), locked: false });
  },
  startRun: () => {
    const run: RunState = { ...emptyRun(), phase: "running", running: true };
    set({ run, locked: true });
    persist(get());
  },
  resumeRun: () => {
    // keep classification / preWhiten / variants / usage / events; clear the
    // terminal flags and re-enter running. The use case reuses cached artifacts.
    const prev = get().run;
    const run: RunState = {
      ...prev,
      phase: "running",
      running: true,
      cancelled: false,
      failedStage: null,
      error: null,
      result: null,
      solveFraction: 0,
      solveStarted: false,
    };
    set({ run, locked: true });
    persist(get());
  },
  canResume: () => {
    const r = get().run;
    const settled = r.phase === "failed" || r.phase === "cancelled";
    return settled && (!!r.classification || !!r.preWhiten || r.variants.length > 0);
  },
  resetRun: () => {
    // the ONLY path back to idle: clears the persisted session + unlocks levers
    void clearSession();
    set({ run: emptyRun(), locked: false });
  },
  hydrate: async () => {
    const snap = await loadSession<SessionSnapshot>();
    if (snap && snap.run && snap.run.phase !== "idle") {
      // a run was in flight or settled when the page unloaded. If it was still
      // "running" it can't resume (the in-memory pipeline is gone) — mark it
      // interrupted so the UI offers a view + Reset, keeping all artifacts.
      const run = snap.run.phase === "running"
        ? { ...snap.run, phase: "failed" as RunPhase, running: false, error: snap.run.error ?? "interrupted by page reload", failedStage: snap.run.failedStage ?? ("solve" as Stage) }
        : snap.run;
      set({ run, settings: snap.frozenSettings, inputImage: snap.inputImage, locked: isLocked(run.phase), hydrated: true });
    } else {
      set({ hydrated: true });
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
          break;
        case "RecolorCompleted":
          run.variants = [...run.variants, { target: e.target, image: e.image, prompt: e.prompt }];
          break;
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
