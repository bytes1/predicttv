import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:4321";
export default defineConfig({
  testDir: "./tests/e2e",
  workers: 1,
  timeout: 60000,
  expect: { timeout: 10000 },
  use: { baseURL, launchOptions:{args:["--enable-unsafe-swiftshader"]} },
  webServer: {
    command: "pnpm start -H 127.0.0.1 -p 4321",
    url: baseURL + "/healthz",
    env: { APP_MODE: "fixture", APP_ORIGIN: baseURL },
  },
});
