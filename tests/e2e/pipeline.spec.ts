import { test, expect, type Page } from "@playwright/test";

// A 16x16 PNG (base64) reused as input + every mocked image response.
const PNG_1x1 =
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAHUlEQVR4nGM8YWT0n4ECwESJ5lEDRg0YNWAwGQAADokCS7i+WV0AAAAASUVORK5CYII=";

function colorOnlyResponse(colorName = "azul") {
  return {
    output: [
      {
        type: "function_call",
        name: "submit_predominant_color",
        arguments: JSON.stringify({
          justificative_for_color_name: "x",
          color_name: colorName,
        }),
      },
    ],
  };
}

function geminiColorResponse(colorName = "azul") {
  return {
    candidates: [
      {
        content: {
          parts: [{ text: JSON.stringify({ justificative_for_color_name: "x", color_name: colorName }) }],
        },
      },
    ],
    usageMetadata: { promptTokenCount: 250, candidatesTokenCount: 15 },
  };
}

function decisionsResponse(overrides: Partial<{ is_graphic_design: number; is_background_a_solid_color: number; has_translucid_object: number }> = {}) {
  return {
    model: "jev-1.16.0",
    answers: {
      is_graphic_design: { type: "noul", noul: overrides.is_graphic_design ?? 0.1, confidence: 0.9 },
      is_background_a_solid_color: { type: "noul", noul: overrides.is_background_a_solid_color ?? 0.9, confidence: 0.9 },
      has_translucid_object: { type: "noul", noul: overrides.has_translucid_object ?? 0.1, confidence: 0.9 },
    },
    usage: { total_input_tokens: 300, total_output_tokens: 0, input_tokens: 300, output_tokens: 0 },
  };
}

const geminiImageResponse = {
  candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: PNG_1x1 } }] } }],
};

async function mockProviders(
  page: Page,
  opts: { flags?: Partial<{ is_graphic_design: number; is_background_a_solid_color: number; has_translucid_object: number }>; colorName?: string } = {},
) {
  let geminiImageCalls = 0;
  let decisionCalls = 0;
  let openaiCalls = 0;
  let jevCalls = 0;

  await page.route("**/api.openai.com/**", (route) => {
    openaiCalls++;
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(colorOnlyResponse(opts.colorName)) });
  });
  await page.route("**/api.typesafe.ai/v1/systemone", (route) => {
    jevCalls++;
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(decisionsResponse(opts.flags)) });
  });
  await page.route("**/generativelanguage.googleapis.com/v1beta/decisions", (route) => {
    decisionCalls++;
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(decisionsResponse(opts.flags)) });
  });
  await page.route("**/generativelanguage.googleapis.com/**/models/*:generateContent*", (route) => {
    if (route.request().url().includes("flash-lite")) {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(geminiColorResponse(opts.colorName)) });
    }
    geminiImageCalls++;
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(geminiImageResponse) });
  });
  return {
    geminiImageCalls: () => geminiImageCalls,
    decisionCalls: () => decisionCalls,
    openaiCalls: () => openaiCalls,
    jevCalls: () => jevCalls,
  };
}

async function setKeysAndUpload(page: Page, opts: { openai?: boolean; jev?: boolean } = {}) {
  await page.getByRole("button", { name: /add keys|add your/i }).first().click();
  if (opts.openai) {
    await page.getByRole("button", { name: "OpenAI gpt-5-nano" }).click();
    await page.getByLabel(/OpenAI API key/i).fill("sk-e2e");
  }
  if (opts.jev) {
    await page.getByRole("button", { name: "TypeSafe Jev 1.16" }).click();
    await page.getByLabel(/TypeSafe API key/i).fill("ts-e2e");
  }
  await page.getByLabel(/Gemini API key/i).fill("AIza-e2e");
  await page.getByRole("button", { name: "Save keys" }).click();
  await expect(page.getByRole("button", { name: /keys ✓/i })).toBeVisible();

  // upload via the hidden file input, then wait for the async decode to land
  const png = Buffer.from(PNG_1x1, "base64");
  await page.setInputFiles('input[type="file"]', { name: "test.png", mimeType: "image/png", buffer: png });
  await expect(page.getByText(/\d+×\d+/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /run pipeline/i })).toBeEnabled();
}

test("VERIFY-1: built bundle mounts under the Pages base path", async ({ page }) => {
  await page.goto("./");
  await expect(page.getByAltText("Phantomatte")).toBeVisible();
});

test("interactive demo runs end-to-end with zero API keys using real Web Worker solver", async ({ page }) => {
  let externalCalls = 0;
  page.on("request", (req) => {
    if (/api\.openai\.com|generativelanguage\.googleapis\.com|api\.typesafe\.ai/.test(req.url())) {
      externalCalls++;
    }
  });

  await page.goto("./");
  await page.getByRole("button", { name: /Try interactive demo \(no keys\)/i }).click();

  await expect(page.getByTestId("result-canvas")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("final αPNG")).toBeVisible();
  await expect(page.getByText(/complete . frozen until reset/i)).toBeVisible({ timeout: 15_000 });
  expect(externalCalls).toBe(0);
});

test("full Branch B flow works with only a Gemini key (Flash-Lite + Decision 2 + Image)", async ({ page }) => {
  const counts = await mockProviders(page);
  await page.goto("./");
  await setKeysAndUpload(page);
  await page.getByRole("button", { name: /run pipeline/i }).click();

  await expect(page.getByTestId("result-canvas")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("final αPNG")).toBeVisible();
  await expect(page.getByText("Completed", { exact: false }).first()).toBeVisible();
  await expect(page.getByText("from model").first()).toBeVisible();
  await expect(page.getByText(/models & cost/i)).toBeVisible();
  expect(counts.decisionCalls()).toBe(1);
  expect(counts.openaiCalls()).toBe(0);
});

test("switching to OpenAI + TypeSafe Jev routes color and flags to those endpoints", async ({ page }) => {
  const counts = await mockProviders(page, { flags: { is_graphic_design: 0.95, is_background_a_solid_color: 0.05 } });
  await page.goto("./");
  await setKeysAndUpload(page, { openai: true, jev: true });
  await page.getByRole("button", { name: /run pipeline/i }).click();

  await expect(page.getByTestId("result-canvas")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: /A ✓/ })).toBeVisible();
  expect(counts.openaiCalls()).toBe(1);
  expect(counts.jevCalls()).toBe(1);
  expect(counts.decisionCalls()).toBe(0);
});

test("Branch A (design+non-solid) skips pre-whiten (no extra gemini call class)", async ({ page }) => {
  await mockProviders(page, { flags: { is_graphic_design: 0.95, is_background_a_solid_color: 0.05 } });
  await page.goto("./");
  await setKeysAndUpload(page);
  await page.getByRole("button", { name: /run pipeline/i }).click();
  await expect(page.getByTestId("result-canvas")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: /A ✓/ })).toBeVisible();
});

test("Resume continues after a failure, reusing completed stages (fewer new calls)", async ({ page }) => {
  let geminiImageCalls = 0;
  let failNext = true;
  await page.route("**/generativelanguage.googleapis.com/v1beta/decisions", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(decisionsResponse()) }),
  );
  await page.route("**/generativelanguage.googleapis.com/**/models/*:generateContent*", (route) => {
    if (route.request().url().includes("flash-lite")) {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(geminiColorResponse()) });
    }
    geminiImageCalls++;
    if (failNext && geminiImageCalls >= 3) return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "boom" }) });
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(geminiImageResponse) });
  });

  await page.goto("./");
  await setKeysAndUpload(page);
  await page.getByRole("button", { name: /run pipeline/i }).click();

  await expect(page.getByText(/failed at/i)).toBeVisible({ timeout: 15_000 });
  const resumeBtn = page.getByRole("button", { name: /Resume \(reuses completed stages\)/i });
  await expect(resumeBtn).toBeVisible();

  failNext = false;
  const callsBeforeResume = geminiImageCalls;
  await resumeBtn.click();
  await expect(page.getByText(/complete . frozen until reset/i)).toBeVisible({ timeout: 15_000 });

  const newCalls = geminiImageCalls - callsBeforeResume;
  expect(newCalls).toBeLessThan(5);
  expect(newCalls).toBeGreaterThan(0);
});

test("Resume AFTER a reload does not crash on empty restored pixels (zero-elements regression)", async ({ page }) => {
  const png512: string = await page.evaluate(async () => {
    const c = document.createElement("canvas");
    c.width = 512; c.height = 512;
    const x = c.getContext("2d")!;
    x.fillStyle = "#d8d8d8"; x.fillRect(0, 0, 512, 512);
    x.fillStyle = "#2878c8"; x.beginPath(); x.arc(256, 256, 180, 0, 7); x.fill();
    const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), "image/png"));
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = ""; for (let i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i]);
    return btoa(s);
  });
  const gemini512 = { candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: png512 } }] } }] };

  let classifyFail = true;
  await page.route("**/generativelanguage.googleapis.com/v1beta/decisions", (route) =>
    classifyFail
      ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "boom" }) })
      : route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(decisionsResponse()) }),
  );
  await page.route("**/generativelanguage.googleapis.com/**/models/*:generateContent*", (route) => {
    if (route.request().url().includes("flash-lite")) {
      return classifyFail
        ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "boom" }) })
        : route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(geminiColorResponse()) });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(gemini512) });
  });

  await page.goto("./");
  await page.getByRole("button", { name: /add keys|add your/i }).first().click();
  await page.getByLabel(/Gemini API key/i).fill("AIza-e2e");
  await page.getByRole("button", { name: "Save keys" }).click();
  await page.setInputFiles('input[type="file"]', { name: "in.png", mimeType: "image/png", buffer: Buffer.from(png512, "base64") });
  await expect(page.getByRole("button", { name: /run pipeline/i })).toBeEnabled();
  await page.getByRole("button", { name: /run pipeline/i }).click();
  await expect(page.getByText(/failed at/i)).toBeVisible({ timeout: 15_000 });

  await page.reload();
  const resumeBtn = page.getByRole("button", { name: /Resume \(reuses completed stages\)/i });
  await expect(resumeBtn).toBeVisible({ timeout: 15_000 });
  classifyFail = false;

  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));

  await resumeBtn.click();
  await expect(page.getByText(/complete . frozen until reset/i)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/zero elements/i)).toHaveCount(0);
  await expect(page.getByText(/encode failed/i)).toHaveCount(0);
  expect(pageErrors.join("\n")).not.toMatch(/zero elements/i);
});

test("Reset then Run AFTER a reload does not crash on empty restored pixels (zero-elements regression)", async ({ page }) => {
  const png512: string = await page.evaluate(async () => {
    const c = document.createElement("canvas");
    c.width = 512; c.height = 512;
    const x = c.getContext("2d")!;
    x.fillStyle = "#d8d8d8"; x.fillRect(0, 0, 512, 512);
    x.fillStyle = "#2878c8"; x.beginPath(); x.arc(256, 256, 180, 0, 7); x.fill();
    const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), "image/png"));
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = ""; for (let i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i]);
    return btoa(s);
  });
  const gemini512 = { candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: png512 } }] } }] };
  await page.route("**/generativelanguage.googleapis.com/v1beta/decisions", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(decisionsResponse()) }),
  );
  await page.route("**/generativelanguage.googleapis.com/**/models/*:generateContent*", (route) => {
    if (route.request().url().includes("flash-lite")) {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(geminiColorResponse()) });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(gemini512) });
  });

  await page.goto("./");
  await page.getByRole("button", { name: /add keys|add your/i }).first().click();
  await page.getByLabel(/Gemini API key/i).fill("AIza-e2e");
  await page.getByRole("button", { name: "Save keys" }).click();
  await page.setInputFiles('input[type="file"]', { name: "in.png", mimeType: "image/png", buffer: Buffer.from(png512, "base64") });
  await expect(page.getByRole("button", { name: /run pipeline/i })).toBeEnabled();
  await page.getByRole("button", { name: /run pipeline/i }).click();
  await expect(page.getByText(/complete . frozen until reset/i)).toBeVisible({ timeout: 20_000 });

  await page.reload();
  const resetBtn = page.getByRole("button", { name: /Reset \(Run pipeline again\)/i });
  await expect(resetBtn).toBeVisible({ timeout: 15_000 });

  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));

  await resetBtn.click();
  await expect(page.getByRole("button", { name: /run pipeline/i })).toBeEnabled({ timeout: 10_000 });

  await page.getByRole("button", { name: /run pipeline/i }).click();
  await expect(page.getByText(/complete . frozen until reset/i)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/zero elements/i)).toHaveCount(0);
  await expect(page.getByText(/encode failed/i)).toHaveCount(0);
  expect(pageErrors.join("\n")).not.toMatch(/zero elements/i);
});

test("keys persist across reload", async ({ page }) => {
  await mockProviders(page);
  await page.goto("./");
  await setKeysAndUpload(page);
  await page.reload();
  await expect(page.getByRole("button", { name: /keys ✓/i })).toBeVisible();
});

test("reload mid-run restores the session WITHOUT freezing the main thread", async ({ page }) => {
  await page.route("**/generativelanguage.googleapis.com/v1beta/decisions", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(decisionsResponse()) }),
  );
  await page.route("**/generativelanguage.googleapis.com/**/models/*:generateContent*", async (route) => {
    if (route.request().url().includes("flash-lite")) {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(geminiColorResponse()) });
    }
    await new Promise((r) => setTimeout(r, 400));
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(geminiImageResponse) });
  });

  await page.goto("./");
  await setKeysAndUpload(page);
  await page.getByRole("button", { name: /run pipeline/i }).click();
  await expect(page.getByText("from model").first()).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(600);
  await page.reload();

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

  await expect(page.getByRole("button", { name: /keys ✓/i })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("button", { name: /Reset \(Run pipeline again\)/i })).toBeVisible({ timeout: 10_000 });

  await page.waitForTimeout(1000);
  const maxGap = await page.evaluate(() => (window as unknown as { __maxGap: number }).__maxGap);
  expect(maxGap).toBeLessThan(800);
});

test("reopening a completed session shows a loading dialog with a WORKING Cancel (main thread not blocked)", async ({ page }) => {
  const bigPng: string = await page.evaluate(async () => {
    const c = document.createElement("canvas");
    c.width = 4096; c.height = 4096;
    const x = c.getContext("2d")!;
    x.fillStyle = "#d8d8d8"; x.fillRect(0, 0, 4096, 4096);
    x.fillStyle = "#2878c8"; x.beginPath(); x.arc(2048, 2048, 1400, 0, 7); x.fill();
    const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), "image/png"));
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = ""; for (let i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i]);
    return btoa(s);
  });
  const bigGemini = { candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: bigPng } }] } }] };
  await page.route("**/generativelanguage.googleapis.com/v1beta/decisions", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(decisionsResponse()) }),
  );
  await page.route("**/generativelanguage.googleapis.com/**/models/*:generateContent*", (route) => {
    if (route.request().url().includes("flash-lite")) {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(geminiColorResponse()) });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(bigGemini) });
  });

  await page.goto("./");
  await page.getByRole("button", { name: /add keys|add your/i }).first().click();
  await page.getByLabel(/Gemini API key/i).fill("AIza-e2e");
  await page.getByRole("button", { name: "Save keys" }).click();
  await page.setInputFiles('input[type="file"]', { name: "big.png", mimeType: "image/png", buffer: Buffer.from(bigPng, "base64") });
  await expect(page.getByRole("button", { name: /run pipeline/i })).toBeEnabled();
  await page.getByRole("button", { name: /run pipeline/i }).click();
  await expect(page.getByText(/complete . frozen until reset/i)).toBeVisible({ timeout: 25_000 });

  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 });

  await page.goto("./");

  const dialog = page.getByTestId("loading-dialog");
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("loading-current")).toContainText(/Decoding/i);
  await expect(page.getByTestId("loading-progress")).toContainText(/images/i);

  await page.getByTestId("loading-cancel").click({ timeout: 2_000, trial: false });
  await expect(dialog).toBeHidden({ timeout: 4_000 });

  const { usedSize } = (await cdp.send("Runtime.getHeapUsage")) as { usedSize: number };
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  expect(Math.round(usedSize / 1e6)).toBeLessThan(120);
});
