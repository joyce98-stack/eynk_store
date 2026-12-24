import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { passwordResets, users } from "@/db/schema";
import { hashToken } from "@/lib/auth";
import { sendEmail } from "@/lib/email";
import { getSettings } from "@/lib/settings";
import { ApiError, handleApiError, readJson } from "@/lib/utils";

export async function POST(req: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(req);
    const email = String(body.email || "").trim().toLowerCase();
    if (!email) throw new ApiError(400, "Enter your email address.");

    const rows = await db.select().from(users).where(eq(users.email, email)).limit(1);
    const user = rows[0];
    if (!user) {
      throw new ApiError(404, "We could not find an account with that email address. Please check it or ask the store owner to reset your password.");
    }

    const token = crypto.randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour
    await db.insert(passwordResets).values({ userId: user.id, tokenHash: hashToken(token), expiresAt });

    const origin = (process.env.APP_URL || new URL(req.url).origin).replace(/\/$/, "");
    const resetUrl = `${origin}/password-reset.html?token=${token}`;
    const settings = await getSettings();

    const emailResult = await sendEmail({
      to: user.email,
      subject: "Reset your EYNK Store password",
      text: `Hello ${user.name},\n\nUse this link within 1 hour to choose a new password:\n${resetUrl}\n\nIf you did not request this, ignore this email.`,
      html: `<p>Hello ${user.name},</p><p>Use this link within 1 hour to choose a new password:</p><p><a href="${resetUrl}">${resetUrl}</a></p>`,
    });

    if (emailResult.sent) {
      return Response.json({
        ok: true,
        emailSent: true,
        message: `A password reset link has been emailed to ${user.email}. It is valid for 1 hour.`,
      });
    }

    // Say plainly that it failed, but never return the link: this endpoint is public, so showing it
    // would let anyone who knows an email address take over that account.
    console.error("[EYNK] Password reset email failed:", emailResult.error);
    await db.delete(passwordResets).where(eq(passwordResets.tokenHash, hashToken(token)));
    return Response.json({
      ok: true,
      emailSent: false,
      storePhone: settings.phone,
      message: `We could not send the reset email. Please contact the store${settings.phone ? ` on ${settings.phone}` : ""} and the owner will give you a temporary password.`,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
