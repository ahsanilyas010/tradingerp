// Acceptance tests for the paths customers depend on. Run them with "npm test" (needs Docker; see README, "Tests").
import { defineConfig } from "@playwright/test";
import { SITE } from "./tests/stack/env.mjs";

export default defineConfig({
  testDir: "tests",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  timeout: 45_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [["list"], ["github"], ["html", { open: "never" }]] : "list",
  use: { baseURL: SITE, viewport: { width: 1280, height: 900 }, trace: "retain-on-failure", screenshot: "only-on-failure" },
  // Builds the site first. While developing you can leave "node tests/stack/server.mjs" running (restart it after a change).
  webServer: { reuseExistingServer: !process.env.CI, command: "node tests/stack/server.mjs", url: SITE, timeout: 90_000, stdout: "ignore" },
});
