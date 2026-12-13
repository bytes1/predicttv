import { test, expect } from "@playwright/test";

test("paper order debits private account and publishes a safe fill", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Markets" }).click();
  await page.getByRole("button", { name: /YES · 56 ticks/ }).click();
  await page.getByRole("button", { name: "Place paper order" }).click();
  await expect(page.getByText(/Bought 1 YES at 56 ticks/)).toBeVisible();
  await expect(page.getByText("Shares · YES 1 / NO 0")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Portfolio" }).click();
  await expect(page.getByText("999.44 paper credits")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Activity" }).click();
  await expect(page.getByText("A paper order was filled.").first()).toBeVisible();
});
