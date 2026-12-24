import fs from "node:fs";

async function main() {
  if (fs.existsSync(".env")) process.loadEnvFile(".env");
  const { diagnoseEmail } = await import("../backend/lib/email");
  const to = process.argv[2] || process.env.TEST_EMAIL_TO;
  console.log("=== EYNK Store — check_email diagnostics ===\n");
  const result = await diagnoseEmail(to);
  console.log("Configuration values:");
  for (const [k, v] of Object.entries(result.summary)) console.log(`  ${k.padEnd(12)}: ${v}`);
  console.log("\nStep-by-step checks:");
  for (const s of result.steps) {
    console.log(`  [${s.ok ? "PASS" : "FAIL"}] ${s.step}\n         ${s.detail}`);
  }
  if (!result.ok) {
    console.log("\nHow to fix on Windows (backend .env equivalent):");
    console.log("  1. Copy .env.example to .env (or edit your .env file).");
    console.log("  2. For Gmail: enable 2-Step Verification, create an App Password at https://myaccount.google.com/apppasswords");
    console.log("     Set SMTP_HOST=smtp.gmail.com, SMTP_PORT=587, SMTP_USER=you@gmail.com, SMTP_PASS=<16-char app password>.");
    console.log("  3. Or use SendGrid Mail Send SMTP: SMTP_HOST=smtp.sendgrid.net, SMTP_PORT=587, SMTP_USER=apikey, SMTP_PASS=<SG key>.");
    console.log("  4. Restart the server. Meanwhile the owner can give out temporary passwords from Customers or Staff.");
    process.exitCode = 1;
  } else {
    console.log("\nOverall: OK" + (to ? ` — test message sent to ${to}` : " (pass an email address as first argument to send a real test message)"));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
