import { defineConfig, devices } from "@playwright/test";
import { config as loadEnv } from "dotenv";

// Values stay in this process only (never printed). E2E runs against the isolated TEST database so synthetic
// accounts (including a synthetic platform role, FR-08.10) never touch development data or real credentials.
loadEnv({ path: new URL("../../.env", import.meta.url), quiet: true });
if (!process.env.TEST_DATABASE_URL) throw new Error("TEST_DATABASE_URL is required for e2e");

const WEB_URL = process.env.WEB_URL ?? "http://localhost:3000";
const API_URL = process.env.API_URL ?? "http://127.0.0.1:4000";

export default defineConfig({
  testDir: "./tests",
  fullyParallel: true,
  // Registration (password hashing) plus first-compile of next dev is slow; many parallel workers hit 5s expects.
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  use: { baseURL: WEB_URL, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "pnpm --filter api dev",
      url: `${API_URL}/health`,
      reuseExistingServer: !process.env.CI,
      // Many specs register users from one IP; lift the per-IP auth limit only for e2e.
      env: {
        AUTH_RATE_LIMIT: "1000",
        API_PORT: new URL(API_URL).port || "4000",
        DATABASE_URL: process.env.TEST_DATABASE_URL,
      },
    },
    {
      command: "pnpm --filter web dev",
      url: WEB_URL,
      reuseExistingServer: !process.env.CI,
      env: { API_BASE_URL: API_URL },
    },
  ],
});
