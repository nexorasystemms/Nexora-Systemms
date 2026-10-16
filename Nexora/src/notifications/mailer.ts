import nodemailer, { type Transporter } from "nodemailer";
import { env } from "../config/env.js";

export interface Email {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export const mailConfigured = () => Boolean(env.smtpUser && env.smtpPass);

let transport: Transporter | null = null;

function getTransport() {
  transport ??= nodemailer.createTransport({
    host: env.smtpHost,
    port: env.smtpPort,
    // Port 465 is implicit TLS; 587 upgrades with STARTTLS.
    secure: env.smtpPort === 465,
    auth: { user: env.smtpUser, pass: env.smtpPass },
  });
  return transport;
}

/** Sends one email. When SMTP is not configured it prints the email and reports it as not sent. */
export async function sendMail(email: Email): Promise<{ sent: boolean; reason?: string }> {
  if (!mailConfigured()) {
    console.log(`[mail not configured] would send to ${email.to}\n  Subject: ${email.subject}\n  ${email.text.replace(/\n/g, "\n  ")}`);
    return { sent: false, reason: "SMTP is not configured (set SMTP_USER and SMTP_PASS)." };
  }
  await getTransport().sendMail({
    from: env.mailFrom ?? `TMU CashLoan CC <${env.smtpUser}>`,
    to: email.to,
    subject: email.subject,
    text: email.text,
    html: email.html,
  });
  return { sent: true };
}
