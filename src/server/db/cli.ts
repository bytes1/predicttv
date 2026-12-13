import { loadEnvConfig } from "@next/env";
import { guarded, poolFor } from "./connection";
import { migrate, seed } from "./setup";

async function main() {
  loadEnvConfig(process.cwd(), true);
  const command = process.argv[2];
  if (!["migrate", "seed"].includes(command)) throw Error();
  const pool = poolFor(guarded("dev"));
  try {
    await (command === "seed" ? seed(pool) : migrate(pool));
    console.log("Development database command completed.");
  } finally {
    await pool.end();
  }
}
main().catch(() => {
  console.error(
    "Database command refused or failed. Check development branch confirmation and migration state.",
  );
  process.exitCode = 1;
});
