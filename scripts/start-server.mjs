import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const nextBin = require.resolve("next/dist/bin/next");

const passthrough = process.argv.slice(2);
const hasFlag = (shortFlag, longFlag) =>
  passthrough.some(
    (arg) =>
      arg === shortFlag ||
      arg === longFlag ||
      arg.startsWith(longFlag + "="),
  );

const args = ["start", ...passthrough];
if (!hasFlag("-H", "--hostname")) {
  args.push("-H", process.env.HOSTNAME?.trim() || "0.0.0.0");
}
if (!hasFlag("-p", "--port")) {
  const rawPort = (process.env.PORT ?? "3000").trim();
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error("Invalid PORT environment variable");
    process.exit(1);
  }
  args.push("-p", String(port));
}

const child = spawn(process.execPath, [nextBin, ...args], {
  stdio: "inherit",
  env: process.env,
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    if (child.exitCode === null) child.kill(signal);
  });
}

child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 0);
});
