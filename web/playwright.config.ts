// SPDX-License-Identifier: MIT
// Playwright against a local anvil node only (M5_BUILD 5.7). No public RPC, no keys: the test
// provider in e2e/ forwards to anvil, where the demo's roles are impersonated.
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI === undefined ? "list" : [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  use: { baseURL: `http://localhost:${process.env.E2E_PREVIEW_PORT ?? "4180"}`, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
