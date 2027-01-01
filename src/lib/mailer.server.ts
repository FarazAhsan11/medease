import "server-only";

import { after } from "next/server";
import { createTransport } from "nodemailer";

import { getEmailEnv } from "@/lib/env.server";
import type { EmailContent } from "@/lib/render-email";
import { createAdminClient } from "@/lib/supabase/admin";

// What happens when the address bounced or marked us as spam (NTF-04,
// docs/email-delivery.md). "account": the person is waiting for it to get into
// or manage their account, so spam reports don't stop it and a bounced address
// still gets one a day. "update": everything else, which stops. "internal": our
// own support inbox, which is never checked.
type EmailKind = "account" | "update" | "internal";

type Message = {
  to: string;
  kind: EmailKind;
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

// False when the address is on our do-not-send list. If that check fails the
// email goes out: one more bounce does less harm than a lost password reset.
async function maySend(to: string, kind: EmailKind) {
  if (kind === "internal") return true;

  const { data, error } = await createAdminClient().rpc("claim_email_send", {
    p_email: to,
    p_kind: kind,
  });
  if (error) console.error("Email suppression check failed:", error.code);
  return data !== false;
}

// A bounced address gets one account email a day; one that never left doesn't
// count.
async function releaseSend(to: string) {
  const { error } = await createAdminClient().rpc("release_email_send", {
    p_email: to,
  });
  if (error) console.error("Releasing an email try failed:", error.code);
}

// Answers false, and sends nothing, when the address is suppressed. Throws when
// the send itself fails.
export async function sendMail({
  to,
  kind,
  subject,
  html,
  text,
  replyTo,
}: Message): Promise<boolean> {
  if (!(await maySend(to, kind))) return false;

  try {
    await getTransporter().sendMail({
      from: getEmailEnv().EMAIL_FROM,
      to,
      replyTo,
      subject,
      html,
      text,
    });
    return true;
  } catch (error) {
    logSendFailure(subject, error);
    if (kind === "account") await releaseSend(to);
    throw error;
  }
}

type Mail = {
  to: string | null;
  kind: EmailKind;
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
  await sendMail({
    to: mail.to,
    kind: mail.kind,
    replyTo: mail.replyTo,
    ...mail.content,
  });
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
