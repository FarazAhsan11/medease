import "server-only";

import { after } from "next/server";
import { createTransport } from "nodemailer";

import { getEmailEnv } from "@/lib/env.server";
import type { EmailContent } from "@/lib/render-email";

type Message = {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
};

let transporter: ReturnType<typeof createTransport> | undefined;

// One pooled SMTP connection per server process, so only the first email
// pays for connecting and logging in.
function getTransporter() {
  if (transporter) return transporter;

  const env = getEmailEnv();
  transporter = createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_PORT === 465,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD },
    pool: true,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });

  return transporter;
}

export async function sendMail({ to, subject, html, text, replyTo }: Message) {
  try {
    await getTransporter().sendMail({
      from: getEmailEnv().EMAIL_FROM,
      to,
      replyTo,
      subject,
      html,
      text,
    });
  } catch (error) {
    logSendFailure(subject, error);
    throw error;
  }
}

type Mail = {
  to: string | null;
  content: EmailContent;
  // Where a reply goes, when not the sender address.
  replyTo?: string;
  // For an email the recipient can turn off: asked after the response, and the
  // mail is skipped when it answers false.
  wanted?: () => Promise<boolean>;
};

async function deliver(mail: Mail) {
  if (!mail.to) return;
  if (mail.wanted && !(await mail.wanted())) return;
  await sendMail({ to: mail.to, replyTo: mail.replyTo, ...mail.content });
}

// Sends after the response, so a slow SMTP server never delays the action
// that triggered the email. A failed email is logged (by sendMail) and never
// undoes that action. Mails without a recipient are skipped.
export function sendMailAfterResponse(mails: Mail[]) {
  after(async () => {
    await Promise.allSettled(mails.map(deliver));
  });
}

// Nodemailer messages can include recipient addresses, so log codes only.
function logSendFailure(subject: string, error: unknown) {
  const { code, responseCode } = (error ?? {}) as {
    code?: string;
    responseCode?: number;
  };
  const hint =
    code === "EAUTH"
      ? " Check SMTP_USER and SMTP_PASSWORD (Gmail needs an App Password)."
      : code === "ECONNECTION" || code === "ETIMEDOUT"
        ? " Check SMTP_HOST and SMTP_PORT."
        : "";

  console.error(
    `Sending "${subject}" failed (${code ?? "unknown"}${responseCode ? ` ${responseCode}` : ""}).${hint}`,
  );
}
