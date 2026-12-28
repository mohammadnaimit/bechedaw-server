import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";
import { Types } from "mongoose";
import env from "../config/env.js";
import { User } from "../modules/user/user.model.js";

/**
 * Optional transactional e-mails (order confirmation, payment success,
 * listing decisions, seller application decisions).
 *
 * Everything is best-effort: when EMAIL_ENABLED is not "true" or SMTP is
 * unconfigured the send is skipped, and a transport failure is only logged —
 * an e-mail problem can never break a business flow.
 */

let transporter: Transporter | null = null;

function getTransporter(): Transporter {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === 465,
      auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
    });
  }
  return transporter;
}

export function emailEnabled(): boolean {
  return (
    env.EMAIL_ENABLED && Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS)
  );
}

/** Sends one e-mail. Never throws. */
export async function sendEmail(to: string, subject: string, text: string): Promise<void> {
  if (!emailEnabled()) {
    console.log(`[email skipped] "${subject}" -> ${to || "(no address)"}`);
    return;
  }
  if (!to) return;

  try {
    await getTransporter().sendMail({
      from: env.EMAIL_FROM || env.SMTP_USER,
      to,
      subject,
      text,
    });
    console.log(`[email sent] "${subject}" -> ${to}`);
  } catch (error) {
    console.error(
      `[email failed] "${subject}" -> ${to}:`,
      error instanceof Error ? error.message : error,
    );
  }
}

/**
 * Looks up the recipient's address and e-mails them. Silently returns when
 * e-mails are disabled (no extra DB query) and never throws.
 */
export async function emailUser(
  userId: unknown,
  subject: string,
  text: string,
): Promise<void> {
  if (!emailEnabled()) return;
  try {
    const id = String(userId ?? "");
    if (!Types.ObjectId.isValid(id)) return;
    const user = await User.findById(id).select("email name").lean();
    if (user?.email) await sendEmail(user.email, subject, text);
  } catch (error) {
    console.error(
      "[email lookup failed]:",
      error instanceof Error ? error.message : error,
    );
  }
}
