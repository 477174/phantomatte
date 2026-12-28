// DemoProvider — replays a real pre-recorded OpenAI + Gemini trace while the
// composition root runs the REAL least-squares solver in a Web Worker.

import { CancelledError } from "@/domain/errors.ts";
import type { CallTokens, ColorTarget, PreWhitenResult, RasterImage, RecolorResult } from "@/domain/models.ts";
import type { ClassificationResult, ColorClassifierPort, ImageCodecPort, ImageEditorPort } from "@/application/ports.ts";

export interface DemoManifestVariant {
  key: string;
  hex: string;
  file: string;
  prompt: string;
  model: string;
  usage?: CallTokens;
}

export interface DemoManifest {
  id: string;
  title: string;
  source: string;
  classification: ClassificationResult;
  preWhiten?: {
    file: string;
    prompt: string;
    model: string;
    usage?: CallTokens;
  };
  variants: DemoManifestVariant[];
}

export interface LoadedDemoBundle {
  manifest: DemoManifest;
  input: RasterImage;
  preWhiten?: RasterImage;
  variants: Record<string, RasterImage>;
}

function joinUrl(baseUrl: string, path: string): string {
  const base = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  const rel = path.replace(/^\/+/, "");
  return `${base}${rel}`;
}

async function fetchOrThrow(url: string, signal?: AbortSignal, fetchFn: typeof fetch = fetch): Promise<Response> {
  const res = await fetchFn(url, { signal });
  if (!res.ok) {
    throw new Error(`Failed to load demo asset (${res.status}): ${url}`);
  }
  return res;
}

async function decodeFromUrl(
  url: string,
  codec: ImageCodecPort,
  signal?: AbortSignal,
  fetchFn: typeof fetch = fetch,
): Promise<RasterImage> {
  const res = await fetchOrThrow(url, signal, fetchFn);
  const bytes = new Uint8Array(await res.arrayBuffer());
  return codec.decode(bytes);
}

export async function loadDemoBundle(
  baseUrl: string,
  codec: ImageCodecPort,
  signal?: AbortSignal,
  fetchFn: typeof fetch = fetch,
): Promise<LoadedDemoBundle> {
  const manifestRes = await fetchOrThrow(joinUrl(baseUrl, "demo/manifest.json"), signal, fetchFn);
  const manifest = (await manifestRes.json()) as DemoManifest;
  const input = await decodeFromUrl(joinUrl(baseUrl, `demo/${manifest.source}`), codec, signal, fetchFn);
  const preWhiten = manifest.preWhiten
    ? await decodeFromUrl(joinUrl(baseUrl, `demo/${manifest.preWhiten.file}`), codec, signal, fetchFn)
    : undefined;

  const variants: Record<string, RasterImage> = {};
  for (const v of manifest.variants) {
    variants[v.key] = await decodeFromUrl(joinUrl(baseUrl, `demo/${v.file}`), codec, signal, fetchFn);
  }
  return { manifest, input, preWhiten, variants };
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new CancelledError("cancelled during demo step"));
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new CancelledError("cancelled during demo step"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export class DemoColorClassifier implements ColorClassifierPort {
  constructor(
    private readonly bundle: LoadedDemoBundle,
    private readonly stepDelayMs = 0,
  ) {}

  async classify(_image: RasterImage, signal?: AbortSignal): Promise<ClassificationResult> {
    await delay(this.stepDelayMs, signal);
    return this.bundle.manifest.classification;
  }
}

export class DemoImageEditor implements ImageEditorPort {
  constructor(
    private readonly bundle: LoadedDemoBundle,
    private readonly stepDelayMs = 0,
  ) {}

  async preWhiten(
    _image: RasterImage,
    _opts: { hasTranslucidObject: boolean; isGraphicDesign: boolean; promptOverride?: { preWhiten?: string; translucidness?: string } },
    signal?: AbortSignal,
  ): Promise<PreWhitenResult> {
    await delay(this.stepDelayMs, signal);
    const meta = this.bundle.manifest.preWhiten;
    const img = this.bundle.preWhiten;
    if (!meta || !img) {
      throw new Error("Demo bundle does not include a pre-whitened image for Branch B");
    }
    return { image: img, prompt: meta.prompt, model: meta.model, usage: meta.usage };
  }

  async recolor(
    _image: RasterImage,
    opts: { predominantColor: string; target: ColorTarget; isDesign: boolean; promptOverride?: string },
    signal?: AbortSignal,
  ): Promise<RecolorResult> {
    await delay(this.stepDelayMs, signal);
    const meta =
      this.bundle.manifest.variants.find((v) => v.key === opts.target.key) ??
      this.bundle.manifest.variants[0];
    if (!meta) {
      throw new Error(`Demo bundle has no recolor variants for target '${opts.target.key}'`);
    }
    const image = this.bundle.variants[meta.key];
    if (!image) {
      throw new Error(`Demo bundle is missing decoded image for variant '${meta.key}'`);
    }
    return {
      image,
      prompt: opts.promptOverride ?? meta.prompt,
      colorKey: opts.target.key,
      colorHex: opts.target.hex,
      model: meta.model,
      usage: meta.usage,
    };
  }
}
