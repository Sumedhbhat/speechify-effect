import { defineConfig, devices } from "@playwright/test";

const url = "http://127.0.0.1:5173";

export default defineConfig({
  testDir: "specs",
  globalSetup: "./shell/build.ts",
  build: { external: ["**/packages/**", "**/apps/**", "**/tests/harness/**"] },
  fullyParallel: true,
  workers: process.env.CI ? 2 : 1,
  timeout: 60_000,
  expect: { timeout: 20_000 },
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL: url, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "bun run --filter @speechify/ui dev",
    cwd: "../..",
    url,
    reuseExistingServer: !process.env.CI,
  },
});
