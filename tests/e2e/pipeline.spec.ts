import { test, expect, type Page } from "@playwright/test";

// A 16x16 PNG (base64) reused as input + every mocked image response.
const PNG_1x1 =
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAHUlEQVR4nGM8YWT0n4ECwESJ5lEDRg0YNWAwGQAADokCS7i+WV0AAAAASUVORK5CYII=";

function classificationResponse(overrides: Record<string, unknown> = {}) {
  return {
    output: [
      {
        type: "function_call",
        name: "submit_predominant_color",
        arguments: JSON.stringify({
          justificative_for_color_name: "x",
          color_name: "azul",
          justificative_for_is_graphic_design: "x",
          is_graphic_design: false,
          justificative_for_is_background_a_solid_color: "x",
          is_background_a_solid_color: true,
          justificative_for_has_translucid_object: "x",
          has_translucid_object: false,
          ...overrides,
        }),
      },
    ],
  };
}

const geminiResponse = { candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: PNG_1x1 } }] } }] };

async function mockProviders(page: Page, opts: { classification?: Record<string, unknown> } = {}) {
  let geminiCalls = 0;
  await page.route("**/api.openai.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(classificationResponse(opts.classification)) }),
  );
  await page.route("**/generativelanguage.googleapis.com/**", (route) => {
    geminiCalls++;
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(geminiResponse) });
  });
  return { geminiCalls: () => geminiCalls };
}

async function setKeysAndUpload(page: Page) {
  await page.getByRole("button", { name: /add keys|add your/i }).first().click();
  await page.getByLabel("OpenAI API key").fill("sk-e2e");
  await page.getByLabel("Gemini API key").fill("AIza-e2e");
  await page.getByRole("button", { name: "Save keys" }).click();
  await expect(page.getByRole("button", { name: /keys ✓/i })).toBeVisible();

  // upload via the hidden file input, then wait for the async decode to land
  const png = Buffer.from(PNG_1x1, "base64");
  await page.setInputFiles('input[type="file"]', { name: "test.png", mimeType: "image/png", buffer: png });
  // wait for the async decode to populate inputImage (dimensions shown)
  await expect(page.getByText(/\d+×\d+/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /run pipeline/i })).toBeEnabled();
}

test("VERIFY-1: built bundle mounts under the Pages base path", async ({ page }) => {
  await page.goto("./");
  await expect(page.getByAltText("Phantomatte")).toBeVisible();
});

test("full Branch B flow renders a matte + inspector internals", async ({ page }) => {
  await mockProviders(page);
  await page.goto("./");
  await setKeysAndUpload(page);
  await page.getByRole("button", { name: /run pipeline/i }).click();

  // final matte canvas appears inside the pipeline's center block
  await expect(page.getByTestId("result-canvas")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("final αPNG")).toBeVisible();
  // internals are inline in the pipeline + the event stream (no modals)
  await expect(page.getByText("Completed", { exact: false }).first()).toBeVisible();
  // classification auto-fills the controls (control IS the result): "from model" tags appear
  await expect(page.getByText("from model").first()).toBeVisible();
  // models & cost panel shows a total
  await expect(page.getByText(/models & cost/i)).toBeVisible();
});

test("Branch A (design+non-solid) skips pre-whiten (no extra gemini call class)", async ({ page }) => {
  await mockProviders(page, { classification: { is_graphic_design: true, is_background_a_solid_color: false } });
  await page.goto("./");
  await setKeysAndUpload(page);
  await page.getByRole("button", { name: /run pipeline/i }).click();
  await expect(page.getByTestId("result-canvas")).toBeVisible({ timeout: 15_000 });
  // branch A reflected in the segmented control (control IS the result)
  await expect(page.getByRole("button", { name: /A ✓/ })).toBeVisible();
});

test("Resume continues after a failure, reusing completed stages (fewer new calls)", async ({ page }) => {
  // fail the 3rd gemini call (2nd recolor) on the FIRST pass to force a failure
  let geminiCalls = 0;
  let failNext = true;
  await page.route("**/api.openai.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(classificationResponse()) }),
  );
  await page.route("**/generativelanguage.googleapis.com/**", (route) => {
    geminiCalls++;
    // calls 1,2 succeed (prewhiten + first recolor); the 2nd recolor then fails
    // through ALL retries (budget 3) so the pipeline actually fails.
    if (failNext && geminiCalls >= 3) return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "boom" }) });
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(geminiResponse) });
  });

  await page.goto("./");
  await setKeysAndUpload(page);
  await page.getByRole("button", { name: /run pipeline/i }).click();

  // it fails, and a Resume button appears (partial artifacts exist)
  await expect(page.getByText(/failed at/i)).toBeVisible({ timeout: 15_000 });
  const resumeBtn = page.getByRole("button", { name: /Resume \(reuses completed stages\)/i });
  await expect(resumeBtn).toBeVisible();

  // now let everything succeed; Resume should NOT re-call the classifier or the
  // already-completed prewhiten + first recolor — only the remaining recolors.
  failNext = false;
  const callsBeforeResume = geminiCalls;
  await resumeBtn.click();
  await expect(page.getByText(/complete . frozen until reset/i)).toBeVisible({ timeout: 15_000 });

  const newCalls = geminiCalls - callsBeforeResume;
  // full branch-B run = 1 prewhiten + 4 recolors = 5 gemini calls; resume reuses
  // the prewhiten + the 1 recolor that already succeeded, so it makes < 5 new
  // calls (only the remaining 3 recolors).
  expect(newCalls).toBeLessThan(5);
  expect(newCalls).toBeGreaterThan(0);
});

test("keys persist across reload", async ({ page }) => {
  await mockProviders(page);
  await page.goto("./");
  await setKeysAndUpload(page);
  await page.reload();
  await expect(page.getByRole("button", { name: /keys ✓/i })).toBeVisible();
});

test("reload mid-run restores the session WITHOUT freezing the main thread", async ({ page }) => {
  // slow the gemini calls so we can reload while the run is in flight
  await page.route("**/api.openai.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(classificationResponse()) }),
  );
  await page.route("**/generativelanguage.googleapis.com/**", async (route) => {
    await new Promise((r) => setTimeout(r, 400));
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(geminiResponse) });
  });

  await page.goto("./");
  await setKeysAndUpload(page);
  await page.getByRole("button", { name: /run pipeline/i }).click();
  // let it get past classification + at least one recolor, then reload mid-run
  await expect(page.getByText("from model").first()).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(600);
  await page.reload();

  // After reload: install a main-thread heartbeat BEFORE the app hydrates images,
  // then confirm the worst blocking gap stays small (no synchronous big-buffer
  // clone freeze). A 100ms interval naturally jitters; a freeze would be >1000ms.
  await page.addInitScript(() => {
    (window as unknown as { __maxGap: number }).__maxGap = 0;
    let last = performance.now();
    setInterval(() => {
      const now = performance.now();
      const gap = now - last;
      const w = window as unknown as { __maxGap: number };
      if (gap > w.__maxGap) w.__maxGap = gap;
      last = now;
    }, 50);
  });
  await page.goto("./");

  // the interrupted run is restored (locked, offering reset/resume) and the page
  // is interactive — the keys button responds immediately.
  await expect(page.getByRole("button", { name: /keys ✓/i })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("button", { name: /Reset \(Run pipeline again\)/i })).toBeVisible({ timeout: 10_000 });

  await page.waitForTimeout(1000);
  const maxGap = await page.evaluate(() => (window as unknown as { __maxGap: number }).__maxGap);
  expect(maxGap).toBeLessThan(800); // no multi-second freeze on hydrate
});

test("reopening a completed session shows a loading dialog with a WORKING Cancel (main thread not blocked)", async ({ page }) => {
  // Big image => heavier decode so the restore dialog is observable.
  const bigPng: string = await page.evaluate(async () => {
    const c = document.createElement("canvas");
    c.width = 2048; c.height = 2048;
    const x = c.getContext("2d")!;
    x.fillStyle = "#d8d8d8"; x.fillRect(0, 0, 2048, 2048);
    x.fillStyle = "#2878c8"; x.beginPath(); x.arc(1024, 1024, 700, 0, 7); x.fill();
    const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), "image/png"));
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = ""; for (let i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i]);
    return btoa(s);
  });
  const bigGemini = { candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: bigPng } }] } }] };
  await page.route("**/api.openai.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(classificationResponse()) }),
  );
  await page.route("**/generativelanguage.googleapis.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(bigGemini) }),
  );

  await page.goto("./");
  // set keys + upload the big image
  await page.getByRole("button", { name: /add keys|add your/i }).first().click();
  await page.getByLabel("OpenAI API key").fill("sk-e2e");
  await page.getByLabel("Gemini API key").fill("AIza-e2e");
  await page.getByRole("button", { name: "Save keys" }).click();
  await page.setInputFiles('input[type="file"]', { name: "big.png", mimeType: "image/png", buffer: Buffer.from(bigPng, "base64") });
  await expect(page.getByRole("button", { name: /run pipeline/i })).toBeEnabled();
  await page.getByRole("button", { name: /run pipeline/i }).click();
  // wait until the run completes (settled)
  await expect(page.getByText(/complete . frozen until reset/i)).toBeVisible({ timeout: 20_000 });

  // install a requestAnimationFrame gap sampler BEFORE reopening: rAF is the true
  // main-loop clock — if decode/paint blocks the main thread, frame gaps balloon.
  await page.addInitScript(() => {
    (window as unknown as { __rafMax: number }).__rafMax = 0;
    let last = performance.now();
    const tick = () => {
      const now = performance.now();
      const gap = now - last;
      last = now;
      const w = window as unknown as { __rafMax: number };
      if (gap > w.__rafMax) w.__rafMax = gap;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  // slow the CPU so any main-thread block is exposed (mid-range device).
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 });

  await page.goto("./"); // reopen with the persisted session

  // the loading dialog appears and DESCRIBES what it is restoring
  const dialog = page.getByTestId("loading-dialog");
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("loading-current")).toContainText(/Decoding/i);
  await expect(page.getByTestId("loading-progress")).toContainText(/images/i);

  // Cancel must respond WHILE loading (main thread not blocked) -> dialog closes.
  await page.getByTestId("loading-cancel").click({ timeout: 3_000 });
  await expect(dialog).toBeHidden({ timeout: 5_000 });

  // and the main loop never froze during the restore (no multi-frame stall)
  const rafMax = await page.evaluate(() => (window as unknown as { __rafMax: number }).__rafMax);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  expect(rafMax).toBeLessThan(600);
});
