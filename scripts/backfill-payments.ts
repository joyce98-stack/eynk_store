import fs from "node:fs";
import { sql } from "drizzle-orm";

// Brings orders made before deposits existed up to date. Safe to run more than once.
async function main() {
  if (fs.existsSync(".env")) process.loadEnvFile(".env");
  const { db, pool } = await import("../src/db");
  try {
    await db.execute(
      sql`update payments set status = 'cancelled' where status = 'pending' and reference = '' and checkout_request_id = '' and callback_token_hash = ''`
    );
    console.log("Older orders are up to date.");
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
