import { defineConfig } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { findChromium } from "./lib/chromium.mjs";
import path from "node:path";

const dataDir = path.resolve(process.env.JIANTI_E2E_DATA_DIR ?? `tmp/browser-${crypto.randomUUID()}`);
mkdirSync(dataDir, { recursive: true });
process.env.JIANTI_E2E_DATA_DIR = dataDir;
// Tests that use model helpers directly must share the isolated rate-limit DB.
process.env.JIANTI_DATA_DIR = dataDir;
const browserName = process.env.PLAYWRIGHT_BROWSER || "chromium";
const executablePath = browserName === "chromium" ? findChromium("", process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE) : undefined;
const webPort = { chromium: 3189, firefox: 3190, webkit: 3191 }[browserName];
if (!webPort) throw new Error("PLAYWRIGHT_BROWSER 应为 chromium、firefox 或 webkit");
const baseURL = `http://127.0.0.1:${webPort}`;

export default defineConfig({
  testDir: "./tests/browser", timeout: 30000, workers: 1, retries: 0,
  outputDir: `tmp/browser-results-${browserName}`,
  reporter: process.env.GITHUB_ACTIONS ? [["list"], ["github"]] : "list",
  use: { baseURL, browserName, headless: true, launchOptions: { executablePath }, trace: "retain-on-failure" },
  webServer: {
    command: `node scripts/run-local.mjs --web-port=${webPort} --api-port=${webPort + 100}`,
    url: baseURL + "/api/ready", timeout: 90000, reuseExistingServer: false,
    env: { JIANTI_DATA_DIR: dataDir, JIANTI_DEPLOYMENT_MODE: "local", JIANTI_WEB_HOST: "127.0.0.1",
      APP_BASE_URL: baseURL, JIANTI_WITH_PYTHON: "0", JIANTI_DOCUMENT_PROCESSOR_URL: "" },
  },
});
