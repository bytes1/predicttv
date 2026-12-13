import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { test, expect } from "@playwright/test";

const PORT = 4322;
const ORIGIN = `http://127.0.0.1:${PORT}`;

async function waitForHealth(url: string, timeoutMs = 25000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      /* waiting for server startup */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw Error("Isolated settlement server did not become ready");
}

test("two clients observe the same public settlement outcome and distinct private payouts", async ({
  browser,
}) => {
  test.setTimeout(90000);
  const adminSecret = randomBytes(32).toString("hex");
  const nextCli = join(process.cwd(), "node_modules", "next", "dist", "bin", "next");
  const server = spawn(
    process.execPath,
    [nextCli, "start", "-H", "127.0.0.1", "-p", String(PORT)],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        APP_MODE: "fixture",
        APP_ORIGIN: ORIGIN,
        ADMIN_SECRET: adminSecret,
      },
      stdio: "ignore",
    },
  );

  const first = await browser.newContext({ viewport: { width: 1440, height: 820 } });
  const second = await browser.newContext({ viewport: { width: 1440, height: 820 } });
  const winnerPage = await first.newPage();
  const loserPage = await second.newPage();

  try {
    await waitForHealth(ORIGIN + "/healthz");

    // Unauthorized resolution attempt is rejected (no public resolution endpoint).
    const unauth = await fetch(ORIGIN + "/api/admin/runtime", {
      method: "POST",
      headers: { "X-Runtime-Action": "fixture-settle" },
    });
    expect(unauth.status).toBe(403);

    // Client 1 (winner): open text view & buy 2 YES at 56 ticks (cost 112 ticks).
    await winnerPage.goto(ORIGIN);
    await winnerPage.getByRole("button", { name: "Text view" }).click();
    await winnerPage.getByRole("button", { name: "Markets" }).click();
    await winnerPage.getByRole("button", { name: /YES · 56 ticks/ }).click();
    await winnerPage.getByLabel("Shares").fill("2");
    await winnerPage.getByRole("button", { name: "Place paper order" }).click();
    await expect(
      winnerPage.getByText(/Bought 2 YES at 56 ticks/),
    ).toBeVisible();
    await expect(winnerPage.getByText("Shares · YES 2 / NO 0")).toBeVisible();

    // Client 2 (loser): open text view & buy 1 NO at 47 ticks (cost 47 ticks).
    await loserPage.goto(ORIGIN);
    await loserPage.getByRole("button", { name: "Text view" }).click();
    await loserPage.getByRole("button", { name: "Markets" }).click();
    await loserPage.getByRole("button", { name: /NO · 47 ticks/ }).click();
    await loserPage.getByRole("button", { name: "Place paper order" }).click();
    await expect(
      loserPage.getByText(/Bought 1 NO at 47 ticks/),
    ).toBeVisible();
    await expect(loserPage.getByText("Shares · YES 0 / NO 1")).toBeVisible();

    // Authenticated fixture settlement at exact equality (5.2e-7 W/m² = 520 >= 520 -> YES).
    const settleRes = await fetch(ORIGIN + "/api/admin/runtime", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + adminSecret,
        "X-Runtime-Action": "fixture-settle",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ observedFlux: "5.2e-7" }),
    });
    expect(settleRes.status).toBe(200);
    const settledJson = await settleRes.json();
    expect(settledJson.resolution.outcome).toBe("YES");
    expect(settledJson.resolution.verifierType).toBe("FIXTURE_TEST");
    expect(settledJson.resolution.evidence.verified).toBe(false);
    expect(settledJson.resolution.evidence.testResult).toBe(true);

    // Both clients show the exact same public outcome, evidence, and simulated test distinction.
    for (const page of [winnerPage, loserPage]) {
      await expect(
        page.getByText("SIMULATED TEST RESULT — NOT A VERIFIED OBSERVATION"),
      ).toBeVisible({ timeout: 15000 });
      await expect(
        page.getByText("Resolved YES · 100 ticks per winning share"),
      ).toBeVisible();
      await expect(
        page.getByText(/Observed · 520 nW\/m² vs >= 520 nW\/m²/),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Place paper order" }),
      ).toBeDisabled();
    }

    // Winner checks private Portfolio: +200 ticks -> 1,000.88 paper credits & burned shares.
    await winnerPage.keyboard.press("Escape");
    await winnerPage.getByRole("button", { name: "Portfolio" }).click();
    await expect(winnerPage.getByText("1,000.88 paper credits")).toBeVisible({
      timeout: 10000,
    });
    await expect(
      winnerPage.getByText("Shares · YES 0 / NO 0"),
    ).toBeVisible();
    await expect(
      winnerPage.getByText("Private payout · 2.00 credits (200 ticks)"),
    ).toBeVisible();

    // Loser checks private Portfolio: 0 payout -> 999.53 paper credits & burned shares.
    await loserPage.keyboard.press("Escape");
    await loserPage.getByRole("button", { name: "Portfolio" }).click();
    await expect(loserPage.getByText("999.53 paper credits")).toBeVisible({
      timeout: 10000,
    });
    await expect(loserPage.getByText("Shares · YES 0 / NO 0")).toBeVisible();
    await expect(
      loserPage.getByText("Private payout · 0.00 credits (0 ticks)"),
    ).toBeVisible();

    // Both clients see identical public Activity stream including settlement events.
    await winnerPage.keyboard.press("Escape");
    await winnerPage.getByRole("button", { name: "Activity" }).click();
    await loserPage.keyboard.press("Escape");
    await loserPage.getByRole("button", { name: "Activity" }).click();

    const winnerFeed = winnerPage.getByRole("list", { name: "Public events" });
    const loserFeed = loserPage.getByRole("list", { name: "Public events" });
    await expect(
      winnerFeed.getByText(
        "Simulated test fixture resolved YES (not a verified observation).",
      ),
    ).toBeVisible();
    await expect(
      loserFeed.getByText(
        "Simulated test fixture resolved YES (not a verified observation).",
      ),
    ).toBeVisible();
    expect(await winnerFeed.innerText()).toEqual(await loserFeed.innerText());

    // Public endpoints leak zero private payouts or account balances.
    const publicWorld = await (await fetch(ORIGIN + "/api/world")).text();
    const publicMarkets = await (await fetch(ORIGIN + "/api/markets")).text();
    expect(publicWorld).not.toContain("payoutTicks");
    expect(publicWorld).not.toContain("100088");
    expect(publicMarkets).not.toContain("payoutTicks");
    expect(publicMarkets).not.toContain("100088");

    // Capture a clean public spectator screenshot (Markets public view, no private portfolio).
    const spectator = await browser.newContext({
      viewport: { width: 1720, height: 820 },
    });
    try {
      const sp = await spectator.newPage();
      await sp.goto(ORIGIN);
      await expect(sp.getByRole("button", { name: "Newsroom" })).toBeInViewport({
        timeout: 20000,
      });
      await sp.getByRole("button", { name: "Markets" }).click();
      await expect(
        sp.getByText("Resolved YES · 100 ticks per winning share"),
      ).toBeVisible({ timeout: 10000 });
      await expect(sp.getByText(/Shares · YES/)).not.toBeInViewport();
      await sp.waitForTimeout(450);
      await sp.screenshot({ path: "test-results/settlement.png" });
    } finally {
      await spectator.close();
    }
  } finally {
    await first.close();
    await second.close();
    server.kill();
    await new Promise<void>((resolve) => {
      if (server.exitCode !== null) return resolve();
      server.once("exit", () => resolve());
      setTimeout(resolve, 2000);
    });
  }
});

test("missing evidence shows dispute state with preserved shares until authorized cancellation", async ({
  browser,
}) => {
  test.setTimeout(90000);
  const disputePort = 4323;
  const disputeOrigin = `http://127.0.0.1:${disputePort}`;
  const adminSecret = randomBytes(32).toString("hex");
  const nextCli = join(process.cwd(), "node_modules", "next", "dist", "bin", "next");
  const server = spawn(
    process.execPath,
    [nextCli, "start", "-H", "127.0.0.1", "-p", String(disputePort)],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        APP_MODE: "fixture",
        APP_ORIGIN: disputeOrigin,
        ADMIN_SECRET: adminSecret,
      },
      stdio: "ignore",
    },
  );
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 820 } });
  const page = await ctx.newPage();

  try {
    await waitForHealth(disputeOrigin + "/healthz");
    await page.goto(disputeOrigin);
    await page.getByRole("button", { name: "Text view" }).click();
    await page.getByRole("button", { name: "Markets" }).click();
    await page.getByRole("button", { name: /YES · 56 ticks/ }).click();
    await page.getByRole("button", { name: "Place paper order" }).click();
    await expect(page.getByText(/Bought 1 YES at 56 ticks/)).toBeVisible();

    const [market] = await (await fetch(disputeOrigin + "/api/markets")).json();

    // Missing observation evidence -> DISPUTED (no forced settlement).
    const disputeRes = await fetch(disputeOrigin + "/api/admin/runtime", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + adminSecret,
        "X-Runtime-Action": "fixture-settle",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ missing: true }),
    });
    expect(disputeRes.status).toBe(200);
    await expect(page.getByText("Disputed · No automatic settlement")).toBeVisible({
      timeout: 15000,
    });
    await expect(
      page.getByText("Official observation data was missing at the rule timestamp."),
    ).toBeVisible();
    // Shares stay intact while disputed.
    await expect(page.getByText("Shares · YES 1 / NO 0")).toBeVisible();

    // Authorized cancellation under published policy pays 50 ticks/share (999.44 + 0.50 = 999.94).
    const cancelRes = await fetch(disputeOrigin + "/api/admin/runtime", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + adminSecret,
        "X-Runtime-Action": "cancel",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        marketId: market.id,
        policyReason: "DISPUTE_UNRESOLVABLE",
      }),
    });
    expect(cancelRes.status).toBe(200);
    await expect(
      page.getByText("Cancelled · 50 ticks per YES and NO share"),
    ).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Policy · DISPUTE_UNRESOLVABLE")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Portfolio" }).click();
    await expect(page.getByText("999.94 paper credits")).toBeVisible({
      timeout: 10000,
    });
    await expect(page.getByText("Shares · YES 0 / NO 0")).toBeVisible();
    await expect(
      page.getByText("Private payout · 0.50 credits (50 ticks)"),
    ).toBeVisible();
  } finally {
    await ctx.close();
    server.kill();
    await new Promise<void>((resolve) => {
      if (server.exitCode !== null) return resolve();
      server.once("exit", () => resolve());
      setTimeout(resolve, 2000);
    });
  }
});
