import { defineConfig, devices } from "@playwright/test";

// E2E tests run against a production build on port 3100, backed by the LOCAL
// Supabase stack (npm run db:start at the repo root). Never point them at a
// hosted project: they create users.
const PORT = 3100;
const baseURL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./tests",
  globalSetup: "./tests/global-setup.ts",
  globalTeardown: "./tests/global-teardown.ts",
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  timeout: 45_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "unit", testMatch: "unit/**/*.spec.ts" },
    {
      name: "desktop",
      testMatch: "e2e/**/*.spec.ts",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "mobile",
      testMatch: "e2e/**/*.spec.ts",
      use: { ...devices["Pixel 7"] },
    },
  ],
  webServer: {
    command: `npm run build && npx next start -p ${PORT}`,
    url: `${baseURL}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 240_000,
    stdout: "ignore",
    stderr: "pipe",
    // Same value for the build and the tests (tests/e2e/helpers.ts emailAuthOn).
    env: { NEXT_PUBLIC_EMAIL_AUTH: process.env.NEXT_PUBLIC_EMAIL_AUTH ?? "off" },
  },
});
