import { defineConfig, devices } from "@playwright/test";

// e2e runs against the built bundle served under the Pages base (VERIFY-1) OR
// the dev server. Default: preview the production build at the configured base.
const BASE = process.env.E2E_BASE ?? "/predominant_recolor_project/";
const PORT = 4173;

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  retries: 0,
  use: {
    baseURL: `http://localhost:${PORT}${BASE}`,
    trace: "on-first-retry",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `bun run build && bunx vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}${BASE}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
