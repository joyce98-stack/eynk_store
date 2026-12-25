import fs from "node:fs";
import { eq } from "drizzle-orm";

// Server-side rescue for a locked-out owner: npm run reset_password -- owner@example.com
async function main() {
  if (fs.existsSync(".env")) process.loadEnvFile(".env");
  const email = (process.argv[2] || "").trim().toLowerCase();
  if (!email) throw new Error("Usage: npm run reset_password -- someone@example.com");
  const { db, pool } = await import("../src/db");
  const { sessions, users } = await import("../src/db/schema");
  const { generateTempPassword, hashPassword } = await import("../backend/lib/auth");
  try {
    const temp = generateTempPassword();
    const matched = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
    if (!matched[0]) throw new Error(`No account found for ${email}`);
    const rows = await db
      .update(users)
      .set({ passwordHash: hashPassword(temp), mustChangePassword: true })
      .where(eq(users.id, matched[0].id));
    await db.delete(sessions).where(eq(sessions.userId, matched[0].id));
    console.log(`Temporary password for ${email}: ${temp}\nThey must choose a new one at sign-in.`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
