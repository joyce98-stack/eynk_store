import nodemailer from "nodemailer";

export interface EmailStep {
  step: string;
  ok: boolean;
  detail: string;
}

export function emailConfigSummary() {
  return {
    SMTP_HOST: process.env.SMTP_HOST ? `set (${process.env.SMTP_HOST})` : "NOT SET",
    SMTP_PORT: process.env.SMTP_PORT || "587 (default)",
    SMTP_SECURE: process.env.SMTP_SECURE || "false (default)",
    SMTP_USER: process.env.SMTP_USER ? "set" : "not set (optional for open relays)",
    SMTP_PASS: process.env.SMTP_PASS ? "set" : "not set (optional for open relays)",
    SMTP_FROM: process.env.SMTP_FROM || "not set (will use EYNK Store <no-reply@eynk.local>)",
  };
}

export function createTransport() {
  const host = process.env.SMTP_HOST;
  if (!host) return null;
  const port = Number(process.env.SMTP_PORT || 587);
  return nodemailer.createTransport({
    host,
    port,
    secure: process.env.SMTP_SECURE === "true" || port === 465,
    auth: process.env.SMTP_USER
      ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || "" }
      : undefined,
    connectionTimeout: 8000,
    socketTimeout: 10000,
  });
}

export async function diagnoseEmail(testTo?: string) {
  const steps: EmailStep[] = [];
  const host = process.env.SMTP_HOST;
  steps.push({
    step: "1. SMTP server configured (SMTP_HOST)",
    ok: Boolean(host),
    detail: host
      ? `Found SMTP_HOST=${host}.`
      : "SMTP_HOST is missing in .env — email cannot be sent until an SMTP provider is configured.",
  });
  const transport = createTransport();
  if (!transport) {
    steps.push({
      step: "2. Connect and authenticate to SMTP",
      ok: false,
      detail: "Skipped because SMTP_HOST is not configured.",
    });
    steps.push({
      step: "3. Send a test message",
      ok: false,
      detail: "Skipped — no messages were sent. The owner can reset passwords from Customers or Staff instead.",
    });
    return { ok: false, steps, summary: emailConfigSummary() };
  }

  try {
    await transport.verify();
    steps.push({
      step: "2. Connect and authenticate to SMTP",
      ok: true,
      detail: `Successfully connected and verified ${host}:${process.env.SMTP_PORT || 587}.`,
    });
  } catch (err) {
    steps.push({
      step: "2. Connect and authenticate to SMTP",
      ok: false,
      detail: `SMTP verification failed: ${err instanceof Error ? err.message : String(err)}`,
    });
    steps.push({
      step: "3. Send a test message",
      ok: false,
      detail: "Skipped because the SMTP connection failed.",
    });
    return { ok: false, steps, summary: emailConfigSummary() };
  }

  if (testTo) {
    try {
      const info = await transport.sendMail({
        from: process.env.SMTP_FROM || "EYNK Store <no-reply@eynk.local>",
        to: testTo,
        subject: "EYNK Store — email setup test",
        text: "This is a test email from EYNK Store. Your SMTP settings are working.",
      });
      steps.push({
        step: "3. Send a test message",
        ok: true,
        detail: `Test email accepted by SMTP for ${testTo} (messageId: ${info.messageId}).`,
      });
      return { ok: true, steps, summary: emailConfigSummary() };
    } catch (err) {
      steps.push({
        step: "3. Send a test message",
        ok: false,
        detail: `Sending failed: ${err instanceof Error ? err.message : String(err)}`,
      });
      return { ok: false, steps, summary: emailConfigSummary() };
    }
  }

  steps.push({
    step: "3. Send a test message",
    ok: true,
    detail: "SMTP verified. Supply an email address to run an actual test delivery.",
  });
  return { ok: true, steps, summary: emailConfigSummary() };
}

export async function sendEmail(params: { to: string; subject: string; text: string; html?: string }) {
  const transport = createTransport();
  if (!transport) {
    return {
      sent: false,
      error: "Email is not configured (SMTP_HOST is missing in .env).",
    };
  }
  try {
    const info = await transport.sendMail({
      from: process.env.SMTP_FROM || "EYNK Store <no-reply@eynk.local>",
      to: params.to,
      subject: params.subject,
      text: params.text,
      html: params.html,
    });
    return { sent: true, messageId: info.messageId };
  } catch (err) {
    return {
      sent: false,
      error: err instanceof Error ? err.message : "Unknown SMTP error",
    };
  }
}
