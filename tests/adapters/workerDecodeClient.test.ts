import { describe, it, expect, vi } from "vitest";
import { WorkerDecodeClient } from "@/adapters/outbound/workerDecodeClient.ts";
import type { ImageCodecPort } from "@/application/ports.ts";
import type { RasterImage } from "@/domain/models.ts";
import type { DecodeRequest, DecodeResponse } from "@/workers/decodeMessages.ts";

// A minimal fake ImageBitmap (jsdom has none) so we can assert the client passes
// the worker's display bitmap through untouched.
const fakeBitmap = (w = 1, h = 1) => ({ width: w, height: h, close() {} }) as unknown as ImageBitmap;

// A fake Worker that replies with a fixed RGBA buffer + a display bitmap, so we
// can exercise the client's message plumbing + abort without a real worker.
class FakeWorker implements Partial<Worker> {
  onmessage: ((ev: MessageEvent<DecodeResponse>) => void) | null = null;
  onerror: ((ev: ErrorEvent) => void) | null = null;
  terminated = false;
  posted: DecodeRequest[] = [];
  private replyDelayMs: number;
  constructor(replyDelayMs = 0) { this.replyDelayMs = replyDelayMs; }
  postMessage(req: DecodeRequest): void {
    this.posted.push(req);
    const buf = new Uint8Array([10, 20, 30, 40]).buffer; // 1x1 rgba
    const send = () =>
      this.onmessage?.({ data: { id: req.id, ok: true, width: 1, height: 1, buffer: buf, bitmap: fakeBitmap() } } as MessageEvent<DecodeResponse>);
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
  it("returns full-res RGBA image AND the display bitmap from the worker", async () => {
    const fake = new FakeWorker();
    const client = new WorkerDecodeClient(() => fake as unknown as Worker, fallbackCodec());
    const { image, bitmap } = await client.decodeBlob(blob());
    expect(image.channels).toBe(4);
    expect(image.width).toBe(1);
    expect(Array.from(image.data)).toEqual([10, 20, 30, 40]);
    expect(bitmap).not.toBeNull();
    expect(bitmap!.width).toBe(1);
    expect(fake.posted).toHaveLength(1);
  });

  it("sends maxDisplayDim so the worker can downscale the display bitmap", async () => {
    const fake = new FakeWorker();
    const client = new WorkerDecodeClient(() => fake as unknown as Worker, fallbackCodec());
    await client.decodeBlob(blob());
    expect(fake.posted[0].maxDisplayDim).toBeGreaterThan(0);
  });

  it("reuses ONE worker across many decodes (does not spawn per image)", async () => {
    let built = 0;
    const fake = new FakeWorker();
    const client = new WorkerDecodeClient(() => { built++; return fake as unknown as Worker; }, fallbackCodec());
    await client.decodeBlob(blob());
    await client.decodeBlob(blob());
    await client.decodeBlob(blob());
    expect(built).toBe(1);
    expect(fake.posted).toHaveLength(3);
  });

  it("falls back to the main-thread codec (bitmap=null) when no worker factory is provided", async () => {
    const codec = fallbackCodec();
    const client = new WorkerDecodeClient(null, codec);
    const { image, bitmap } = await client.decodeBlob(blob());
    expect(codec.decode).toHaveBeenCalledOnce();
    expect(image.width).toBe(2); // from the fallback codec
    expect(bitmap).toBeNull();
  });

  it("rejects with AbortError when the signal is already aborted", async () => {
    const client = new WorkerDecodeClient(() => new FakeWorker() as unknown as Worker, fallbackCodec());
    const ac = new AbortController();
    ac.abort();
    await expect(client.decodeBlob(blob(), ac.signal)).rejects.toMatchObject({ name: "AbortError" });
  });

  it("aborts an in-flight decode when the signal fires", async () => {
    const fake = new FakeWorker(50); // slow reply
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

  it("falls back to the codec if the worker factory throws", async () => {
    const codec = fallbackCodec();
    const client = new WorkerDecodeClient(() => { throw new Error("worker unavailable"); }, codec);
    const { image, bitmap } = await client.decodeBlob(blob());
    expect(codec.decode).toHaveBeenCalledOnce();
    expect(image.width).toBe(2);
    expect(bitmap).toBeNull();
  });
});
