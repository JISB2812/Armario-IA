import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "e2e",
  timeout: 30_000,
  use: { baseURL: "http://localhost:4173", viewport: { width: 390, height: 800 }, launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM, args: ["--no-sandbox"] } : {} },
  webServer: { command: "npm run build && npx vite preview --port 4173", url: "http://localhost:4173", reuseExistingServer: true, timeout: 120_000 },
});
