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
    const rows = await db
      .update(users)
      .set({ passwordHash: hashPassword(temp), mustChangePassword: true })
      .where(eq(users.email, email))
      .returning({ id: users.id });
    if (!rows[0]) throw new Error(`No account found for ${email}`);
    await db.delete(sessions).where(eq(sessions.userId, rows[0].id));
    console.log(`Temporary password for ${email}: ${temp}\nThey must choose a new one at sign-in.`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
