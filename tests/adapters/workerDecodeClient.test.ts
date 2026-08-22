import { describe, it, expect, vi } from "vitest";
import { WorkerDecodeClient } from "@/adapters/outbound/workerDecodeClient.ts";
import type { ImageCodecPort } from "@/application/ports.ts";
import type { RasterImage } from "@/domain/models.ts";
import type { DecodeRequest, DecodeResponse } from "@/workers/decodeMessages.ts";

// Minimal fake ImageBitmap (jsdom has none).
const fakeBitmap = (w = 1, h = 1) => ({ width: w, height: h, close() {} }) as unknown as ImageBitmap;

// Fake Worker that replies with dims + a display bitmap (NO full-res buffer).
class FakeWorker implements Partial<Worker> {
  onmessage: ((ev: MessageEvent<DecodeResponse>) => void) | null = null;
  onerror: ((ev: ErrorEvent) => void) | null = null;
  terminated = false;
  posted: DecodeRequest[] = [];
  private replyDelayMs: number;
  constructor(replyDelayMs = 0) { this.replyDelayMs = replyDelayMs; }
  postMessage(req: DecodeRequest): void {
    this.posted.push(req);
    const send = () =>
      this.onmessage?.({ data: { id: req.id, ok: true, width: 4096, height: 2048, bitmap: fakeBitmap(1024, 512) } } as MessageEvent<DecodeResponse>);
    if (this.replyDelayMs > 0) setTimeout(send, this.replyDelayMs);
    else queueMicrotask(send);
  }
  terminate(): void { this.terminated = true; }
  addEventListener(): void {}
  removeEventListener(): void {}
  dispatchEvent(): boolean { return true; }
}

const fallbackCodec = (): ImageCodecPort => ({
  decode: vi.fn(async (): Promise<RasterImage> => ({ width: 2, height: 2, channels: 4, data: new Uint8Array(16).fill(7) })),
  encode: vi.fn(async () => new Blob()),
});

function blob(): Blob { return new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }); }

describe("WorkerDecodeClient", () => {
  it("returns full-res DIMENSIONS + display bitmap, and NO full-res pixel buffer", async () => {
    const fake = new FakeWorker();
    const client = new WorkerDecodeClient(() => fake as unknown as Worker, fallbackCodec());
    const res = await client.decodeBlob(blob());
    expect(res.width).toBe(4096);
    expect(res.height).toBe(2048);
    expect(res.bitmap).not.toBeNull();
    expect(res.bitmap!.width).toBe(1024);
    // the result must NOT carry a heavy RGBA buffer (that caused the ~500MB heap)
    expect((res as unknown as { image?: unknown }).image).toBeUndefined();
    expect((res as unknown as { data?: unknown }).data).toBeUndefined();
  });

  it("sends maxDisplayDim so the worker downscales the display bitmap", async () => {
    const fake = new FakeWorker();
    const client = new WorkerDecodeClient(() => fake as unknown as Worker, fallbackCodec());
    await client.decodeBlob(blob());
    expect(fake.posted[0].maxDisplayDim).toBeGreaterThan(0);
  });

  it("reuses ONE worker across many decodes", async () => {
    let built = 0;
    const fake = new FakeWorker();
    const client = new WorkerDecodeClient(() => { built++; return fake as unknown as Worker; }, fallbackCodec());
    await client.decodeBlob(blob());
    await client.decodeBlob(blob());
    await client.decodeBlob(blob());
    expect(built).toBe(1);
    expect(fake.posted).toHaveLength(3);
  });

  it("main-thread fallback uses createImageBitmap when no worker (dims + bitmap, no pixels)", async () => {
    const gCIB = (globalThis as unknown as { createImageBitmap?: unknown }).createImageBitmap;
    (globalThis as unknown as { createImageBitmap: unknown }).createImageBitmap = vi.fn(async () => fakeBitmap(7, 5));
    try {
      const codec = fallbackCodec();
      const client = new WorkerDecodeClient(null, codec);
      const res = await client.decodeBlob(blob());
      expect(res.width).toBe(7);
      expect(res.height).toBe(5);
      expect(res.bitmap).not.toBeNull();
      expect(codec.decode).not.toHaveBeenCalled(); // preferred createImageBitmap
    } finally {
      (globalThis as unknown as { createImageBitmap?: unknown }).createImageBitmap = gCIB;
    }
  });

  it("fallback uses the codec for dimensions when createImageBitmap is unavailable", async () => {
    const gCIB = (globalThis as unknown as { createImageBitmap?: unknown }).createImageBitmap;
    delete (globalThis as unknown as { createImageBitmap?: unknown }).createImageBitmap;
    try {
      const codec = fallbackCodec();
      const client = new WorkerDecodeClient(null, codec);
      const res = await client.decodeBlob(blob());
      expect(codec.decode).toHaveBeenCalledOnce();
      expect(res.width).toBe(2);
      expect(res.bitmap).toBeNull();
    } finally {
      if (gCIB) (globalThis as unknown as { createImageBitmap: unknown }).createImageBitmap = gCIB;
    }
  });

  it("rejects with AbortError when the signal is already aborted", async () => {
    const client = new WorkerDecodeClient(() => new FakeWorker() as unknown as Worker, fallbackCodec());
    const ac = new AbortController();
    ac.abort();
    await expect(client.decodeBlob(blob(), ac.signal)).rejects.toMatchObject({ name: "AbortError" });
  });

  it("aborts an in-flight decode when the signal fires", async () => {
    const fake = new FakeWorker(50);
    const client = new WorkerDecodeClient(() => fake as unknown as Worker, fallbackCodec());
    const ac = new AbortController();
    const p = client.decodeBlob(blob(), ac.signal);
    ac.abort();
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
  });

  it("dispose() terminates the worker and rejects pending decodes", async () => {
    const fake = new FakeWorker(50);
    const client = new WorkerDecodeClient(() => fake as unknown as Worker, fallbackCodec());
    const p = client.decodeBlob(blob());
    client.dispose();
    expect(fake.terminated).toBe(true);
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
  });
});
