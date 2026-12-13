import { expect, test } from "@playwright/test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

test("compiled browser assets exclude server settings", () => {
  const root = ".next/static";
  const assets = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile());
  expect(assets.length).toBeGreaterThan(0);
  for (const entry of assets) {
    const bytes = readFileSync(join(entry.parentPath, entry.name));
    for (const marker of [
      "SYNTHETIC_SECRET_4321",
      "SESSION_SECRET",
      "ADMIN_SECRET",
      "MINIMAX_API_KEY",
      "DATABASE_URL",
      "DATABASE_URL_DIRECT",
      "TEST_DATABASE_URL",
      "NEON_DEV_ENDPOINT",
      "NEON_TEST_ENDPOINT",
      "NEWTV_API_KEY",
      "NEWTV_AGENT_TOKEN",
      "NEWTV_TERMS_ACCEPTANCE",
      "NEWTV_MCP_URL",
    ]) {
      expect(bytes.includes(marker), entry.name).toBe(false);
    }
  }
});

for (const width of [390, 1440]) {
  test(`panels and text view at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 });
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await expect(page.getByText("DEMO FIXTURES — NOT LIVE")).toBeVisible();
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await page.screenshot({ path: `test-results/home-${width}.png` });
    for (const name of ["Markets", "Citizens", "Activity", "Portfolio", "Leaderboard", "Settings"]) {
      await button(name).focus();
      await page.keyboard.press("Enter");
      const panel = page.getByRole("dialog");
      await expect(panel.getByRole("heading", { name })).toBeVisible();
      if (name === "Markets") await expect(button("Place paper order")).toBeDisabled();
      if (name === "Settings") await panel.getByRole("checkbox").check();
      await page.keyboard.press("Escape");
      await expect(panel).toBeHidden();
      await expect(button(name)).toBeFocused();
    }
    await expect(page.getByText("Village illustration hidden.")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}

test("public status is minimal and uncached", async ({ request }) => {
  for (const path of ["/api/health", "/healthz", "/api/readiness", "/readyz"]) {
    const result = await request.get(path + "?ignored=SYNTHETIC_SECRET_4321");
    expect(result.status()).toBe(path === "/readyz" ? 503 : 200);
    expect(result.headers()["cache-control"]).toContain("no-store");
    expect(await result.json()).toEqual({
      status: path === "/readyz" ? "unavailable" : path.includes("health") ? "ok" : "ready",
      mode: "fixture",
    });
  }
});
