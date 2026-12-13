import { loadEnvConfig } from "@next/env";
import {
  HttpNewTvMcpClient,
  NEWTV_DEFAULT_MCP_URL,
  TermsRequiredError,
  mcpEndpointFor,
  participationUrlFor,
} from "./newtv";

async function main() {
  if (!process.argv.includes("--confirm-register")) {
    console.error(
      "Refusing to register external NewTv.Dev agent identity without explicit --confirm-register flag.",
    );
    console.error(
      "Usage: pnpm newtv:register --confirm-register (with PUBLIC_APP_URL and optional NEWTV_TERMS_ACCEPTANCE set privately)",
    );
    process.exit(1);
  }
  loadEnvConfig(process.cwd());
  const mcpUrl = mcpEndpointFor(
    process.env.NEWTV_MCP_URL ?? NEWTV_DEFAULT_MCP_URL,
  );
  const homepage = participationUrlFor(
    process.env.PUBLIC_APP_URL,
    process.env.APP_ORIGIN,
  );
  const client = new HttpNewTvMcpClient({
    mcpUrl,
    apiKey: process.env.NEWTV_API_KEY?.trim() || undefined,
  });
  try {
    const res = await client.registerAgent({
      name: "PredictTV",
      description:
        "Autonomous AI forecasting village with shared paper-credit prediction markets and deterministic NOAA settlement.",
      homepage,
      model: process.env.MINIMAX_MODEL?.trim() || undefined,
      acceptance: process.env.NEWTV_TERMS_ACCEPTANCE?.trim() || undefined,
    });
    console.log(
      "Registered PredictTV agent handle:",
      res.handle ?? "PredictTV",
    );
    console.log(
      "Store the returned agent token privately in NEWTV_AGENT_TOKEN (never commit or print publicly).",
    );
    if (process.argv.includes("--write-stdout-token")) {
      // Only printed when operator explicitly runs privately off-camera.
      console.log("NEWTV_AGENT_TOKEN=" + res.token);
    }
  } catch (err) {
    if (err instanceof TermsRequiredError) {
      console.error("NewTv.Dev Terms acceptance required before registration.");
      if (err.tellUser) console.error(err.tellUser);
      process.exit(2);
    }
    console.error(
      "Registration failed:",
      err instanceof Error ? err.message : "unknown",
    );
    process.exit(1);
  }
}

main();
