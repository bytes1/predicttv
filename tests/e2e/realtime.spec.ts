import { test, expect } from "@playwright/test";

test("two private sessions share only public activity and recover missed events", async ({
  browser,
}) => {
  const first = await browser.newContext({
    viewport: { width: 1440, height: 820 },
  });
  const second = await browser.newContext();
  const page = await first.newPage();
  const peer = await second.newPage();
  test.setTimeout(75000);
  try {
    await page.goto("/");
    for (const name of [
      "Newsroom",
      "Observatory",
      "Council",
      "Exchange",
      "Studio",
    ])
      await expect(
        page.getByRole("button", { name, exact: true }),
      ).toBeInViewport({ timeout: 25000 });
    await page.getByRole("button", { name: "Zoom in" }).press("Enter");
    await page.getByRole("button", { name: "Reset camera" }).press("Enter");
    await page.getByRole("button", { name: "Reset camera" }).blur();
    await expect(
      page.getByRole("button", { name: "Newsroom" }),
    ).toBeInViewport();
    await page.screenshot({ path: "test-results/village.png" });
    await page.setViewportSize({ width: 390, height: 820 });
    await expect(
      page.getByRole("button", { name: "Markets" }),
    ).toBeInViewport();
    await page.getByRole("button", { name: "Reset camera" }).click();
    await page.screenshot({ path: "test-results/mobile-village.png" });
    await page.setViewportSize({ width: 1440, height: 820 });
    await page.getByRole("button", { name: "Activity" }).click();
    await expect(page.getByText("Connected · Demo")).toBeVisible();
    const list = page.getByRole("list", { name: "Public events" });
    await expect(list.getByRole("listitem").first()).toBeVisible();
    const me = async (p: typeof page) =>
      p.evaluate(async () => {
        const response = await fetch("/api/me");
        if (!response.ok) return null;
        return (await response.json()).participantId as string;
      });
    await expect.poll(async () => !!(await me(page))).toBe(true);
    const id = await me(page);
    await expect(
      list.getByText("A visitor joined the village.").first(),
    ).toBeVisible();
    const before = await list.getByRole("listitem").count();
    await first.setOffline(true);
    await expect(page.getByText("Stale · reconnecting · Demo")).toBeVisible();
    await peer.goto("/");
    await peer.getByRole("button", { name: "Text view" }).click();
    await peer.getByRole("button", { name: "Markets" }).click();
    await peer.getByRole("button", { name: /NO · 47 ticks/ }).click();
    await peer.getByRole("button", { name: "Place paper order" }).click();
    await expect(peer.getByText(/Bought 1 NO/)).toBeVisible();
    await peer.keyboard.press("Escape");
    await peer.getByRole("button", { name: "Activity" }).click();
    const balance = (p: typeof page) =>
      p.evaluate(
        async () => (await (await fetch("/api/me")).json()).availableTicks,
      );
    await expect.poll(() => balance(peer)).toBe("99953");
    await expect.poll(async () => !!(await me(peer))).toBe(true);
    expect((await me(peer)) !== id).toBe(true);
    await first.setOffline(false);
    await expect(page.getByText("Connected · Demo")).toBeVisible({
      timeout: 12000,
    });
    await expect(list.getByRole("listitem")).toHaveCount(before + 2);
    expect(await balance(page)).toBe("100000");
    const other = peer.getByRole("list", { name: "Public events" });
    await expect(other.getByRole("listitem")).toHaveCount(before + 2);
    expect(await other.innerText()).toEqual(await list.innerText());
    const publicData = await page.evaluate(async () =>
      JSON.stringify(await (await fetch("/api/world")).json()),
    );
    expect(publicData.includes(id!) || publicData.includes("Ticks")).toBe(
      false,
    );
    await page.screenshot({ path: "test-results/activity.png" });
    await page.reload();
    await expect.poll(async () => (await me(page)) === id).toBe(true);
    expect((await first.request.get("/api/events?after=-1")).status()).toBe(
      400,
    );
  } finally {
    await first.close();
    await second.close();
  }
});
