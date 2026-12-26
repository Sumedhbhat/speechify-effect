import { defineConfig, devices } from "@playwright/test";

const url = "http://127.0.0.1:5173";

export default defineConfig({
  testDir: "specs",
  globalSetup: "./fake/build.ts",
  fullyParallel: true,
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
