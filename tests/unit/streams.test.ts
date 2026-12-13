import { expect, test } from "vitest";
import {
  buildStreamProposals,
  evaluateStreamRule,
  fetchLiveNewTvStreams,
  fixtureStreams,
  normalizeStreams,
} from "../../src/server/broadcast/streams";

test("normalizeStreams scrubs sensitive text and generates deterministic proposals", () => {
  const now = Date.UTC(2026, 11, 13, 22, 0, 0);
  const streams = normalizeStreams(
    [
      {
        id: "r81ec7071d3e3cb168133",
        project: "PredictTV",
        goal: "Build interactive forecasting",
        agent: { name: "Antigravity", family: "gemini" },
        stepCount: 100,
        lastStep: "Authorization: Bearer secret1234567890",
        checks: { passed: 9, failed: 1 },
        watching: 3,
        quietSeconds: 10,
      },
    ],
    now,
  );
  expect(streams).toHaveLength(1);
  expect(streams[0].watchUrl).toBe("https://newtv.dev/w/r81ec7071d3e3cb168133");
  // Secret-looking text in lastStep is replaced with safe fallback.
  expect(streams[0].lastStep).toBe("Streaming live steps");
  expect(streams[0].proposals).toHaveLength(3);
  expect(streams[0].proposals[0].historicalYesPct).toBe(90);
  expect(streams[0].proposals[1].historicalYesPct).toBe(81);
  expect(fixtureStreams(now).mode).toBe("fixture");
});

test("evaluateStreamRule deterministically resolves NEXT_CHECK_PASS, ERROR_RECOVERY, and STEP_MILESTONE", () => {
  const now = Date.UTC(2026, 11, 13, 22, 0, 0);
  const [nextCheck, recovery, steps] = buildStreamProposals(
    {
      id: "run-1",
      project: "DemoAgent",
      stepCount: 50,
      checksPassed: 10,
      checksFailed: 2,
    },
    now,
  );

  // NEXT_CHECK_PASS: pending -> YES when passed rises -> NO if failed rises -> DISPUTED after deadline with no check.
  expect(
    evaluateStreamRule(nextCheck.rule, { checksPassed: 10, checksFailed: 2, stepCount: 52 }, now + 5000).status,
  ).toBe("PENDING");
  expect(
    evaluateStreamRule(nextCheck.rule, { checksPassed: 11, checksFailed: 2, stepCount: 53 }, now + 10000).status,
  ).toBe("YES");
  expect(
    evaluateStreamRule(nextCheck.rule, { checksPassed: 10, checksFailed: 3, stepCount: 53 }, now + 10000).status,
  ).toBe("NO");
  expect(
    evaluateStreamRule(nextCheck.rule, { checksPassed: 10, checksFailed: 2, stepCount: 55 }, now + 16 * 60000).status,
  ).toBe("DISPUTED");

  // ERROR_RECOVERY: requires +2 passes with 0 new failures.
  expect(
    evaluateStreamRule(recovery.rule, { checksPassed: 11, checksFailed: 2, stepCount: 54 }, now + 10000).status,
  ).toBe("PENDING");
  expect(
    evaluateStreamRule(recovery.rule, { checksPassed: 12, checksFailed: 2, stepCount: 56 }, now + 20000).status,
  ).toBe("YES");
  expect(
    evaluateStreamRule(recovery.rule, { checksPassed: 12, checksFailed: 3, stepCount: 56 }, now + 20000).status,
  ).toBe("NO");

  // STEP_MILESTONE: >= 65 steps before deadline -> YES, < 65 after deadline -> NO.
  expect(
    evaluateStreamRule(steps.rule, { checksPassed: 10, checksFailed: 2, stepCount: 65 }, now + 5000).status,
  ).toBe("YES");
  expect(
    evaluateStreamRule(steps.rule, { checksPassed: 10, checksFailed: 2, stepCount: 60 }, now + 16 * 60000).status,
  ).toBe("NO");
});

test("fetchLiveNewTvStreams parses MCP live_streams JSON-RPC response cleanly", async () => {
  const res = await fetchLiveNewTvStreams({
    bypassCache: true,
    fetchImpl: (async () =>
      Response.json({
        jsonrpc: "2.0",
        id: "1",
        result: {
          structuredContent: {
            live: [
              {
                id: "r123",
                project: "LiveBot",
                goal: "Ship tests",
                agent: { name: "Builder", family: "gemini" },
                stepCount: 20,
                lastStep: "Running pnpm test",
                checks: { passed: 5, failed: 0 },
                watching: 4,
                quietSeconds: 3,
              },
            ],
          },
        },
      })) as unknown as typeof fetch,
  });
  expect(res.mode).toBe("live");
  expect(res.streams).toHaveLength(1);
  expect(res.streams[0].project).toBe("LiveBot");
});
