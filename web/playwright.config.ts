import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/build.ts",
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  reporter: [["list"]],
  use: { browserName: "chromium", trace: "retain-on-failure", actionTimeout: 5000, screenshot: "only-on-failure" },
});
