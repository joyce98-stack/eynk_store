import fs from "node:fs";

async function main() {
  if (fs.existsSync(".env")) process.loadEnvFile(".env");
  const { seedDemo } = await import("../backend/lib/seed");
  const { pool } = await import("../src/db");
  try {
    const result = await seedDemo();
    console.log("\n=== EYNK Store — seed_demo ===");
    console.log(result.message);
    if ("accounts" in result && result.accounts) {
      console.log("\nSign-in accounts:");
      for (const a of result.accounts) console.log(`  ${a.role.padEnd(10)} ${a.email.padEnd(24)} ${a.password}`);
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("seed_demo failed:", err);
  process.exit(1);
});
