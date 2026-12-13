import { test, expect } from "@playwright/test";
test("fixture evidence and independent forecasts stay public", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1720, height: 820 });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Newsroom" })).toBeInViewport({
    timeout: 20000,
  });
  await page.getByRole("button", { name: "Markets" }).click();
  await expect(page.getByText("64% YES")).toBeVisible();
  await expect(page.getByText("38% YES")).toBeVisible();
  await expect(page.getByText("DEMO FIXTURES — NOT LIVE").last()).toBeVisible();
  await page.getByRole("button", { name: /YES · 56 ticks/ }).click();
  await expect(page.getByText("Maximum cost: 56 ticks")).toBeVisible();
  await page.getByText("Evidence & resolution rule").click();
  await expect(page.getByText(/Dispute missing evidence/)).toBeVisible();
  await expect(page.getByText(/Shares · YES/)).not.toBeInViewport();
  await page.screenshot({ path: "test-results/forecast.png" });
  expect((await page.request.post("/api/admin/runtime")).status()).toBe(403);
});
