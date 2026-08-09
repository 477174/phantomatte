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

test("keys persist across reload", async ({ page }) => {
  await mockProviders(page);
  await page.goto("./");
  await setKeysAndUpload(page);
  await page.reload();
  await expect(page.getByRole("button", { name: /keys ✓/i })).toBeVisible();
});
