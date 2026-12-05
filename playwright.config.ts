import { defineConfig, devices } from "@playwright/test";
import { randomBytes } from "node:crypto";

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "interface.spec.ts",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: 1,
  timeout: 30_000,
  globalTimeout: 600_000,
  expect: { timeout: 10_000 },
  outputDir: "test-results/interface",
  reporter: [["list"], ["html", { outputFolder: "playwright-report/interface", open: "never" }]],
  use: {
    baseURL: "http://127.0.0.1:3138",
    locale: "pt-BR",
    timezoneId: "America/Maceio",
    trace: "off",
    screenshot: "off",
  },
  projects: [
    { name: "desktop", use: { browserName: "chromium", viewport: { width: 1280, height: 800 } } },
    { name: "mobile", use: { ...devices["iPhone 13"], browserName: "chromium" } },
  ],
  webServer: {
    command: "node node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port 3138",
    // Esperar a primeira página compilar, além de a porta estar aberta.
    url: "http://127.0.0.1:3138/",
    reuseExistingServer: false,
    timeout: 120_000,
    gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
    env: {
      AM_NEXT_ISOLADO: "true",
      AM_EXIBIR_PROTOTIPOS: "true",
      NEXT_TELEMETRY_DISABLED: "1",
      DATABASE_URL: "",
      NEXTAUTH_URL: "http://127.0.0.1:3138",
      NEXTAUTH_SECRET: randomBytes(32).toString("hex"),
    },
  },
});
