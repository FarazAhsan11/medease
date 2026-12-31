import "server-only";

import { z } from "zod";

const serverEnvSchema = z.object({
  SUPABASE_SECRET_KEY: z.string().min(1),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

export function getServerEnv(): ServerEnv {
  const result = serverEnvSchema.safeParse({
    SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY,
  });

  if (!result.success) {
    throw new Error(
      `Missing or invalid server environment variables. Add them to .env.local.\n${z.prettifyError(result.error)}`,
    );
  }

  return result.data;
}

// Base URL for links in emails. Always from config, never from request
// headers, so a forged Host header can't point a reset link at another site.
// https only, except localhost for development.
const siteUrlSchema = z.url({ protocol: /^https?$/ }).refine(
  (value) => {
    const url = new URL(value);
    return (
      url.protocol === "https:" ||
      url.hostname === "localhost" ||
      url.hostname === "127.0.0.1"
    );
  },
  { message: "Use https (http only for localhost)" },
);

const DEV_SITE_URL = "http://localhost:3000";

// Required in production: instrumentation.ts checks it at startup.
export function getSiteUrl(): string {
  const value = process.env.SITE_URL;
  if (!value && process.env.NODE_ENV !== "production") return DEV_SITE_URL;

  const result = siteUrlSchema.safeParse(value);
  if (!result.success) {
    throw new Error(
      `Missing or invalid SITE_URL, the public address used in email links (e.g. https://medease.pk).\n${z.prettifyError(result.error)}`,
    );
  }

  return new URL(result.data).origin;
}

// Separate from getServerEnv so a missing SMTP setup only breaks email, not
// every server feature.
const emailEnvSchema = z.object({
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int().positive(),
  SMTP_USER: z.string().min(1),
  SMTP_PASSWORD: z.string().min(1),
  EMAIL_FROM: z.string().min(1),
});

export type EmailEnv = z.infer<typeof emailEnvSchema>;

export function getEmailEnv(): EmailEnv {
  const result = emailEnvSchema.safeParse({
    SMTP_HOST: process.env.SMTP_HOST,
    SMTP_PORT: process.env.SMTP_PORT,
    SMTP_USER: process.env.SMTP_USER,
    SMTP_PASSWORD: process.env.SMTP_PASSWORD,
    EMAIL_FROM: process.env.EMAIL_FROM,
  });

  if (!result.success) {
    throw new Error(
      `Missing or invalid email environment variables. Add them to .env.local.\n${z.prettifyError(result.error)}`,
    );
  }

  return result.data;
}

// Where contact form messages are sent to our team (SUP-02). Unset, the
// ticket is still saved and only the email to the team is skipped.
export function getSupportEmail() {
  return process.env.SUPPORT_EMAIL || null;
}

// Protects the scheduled job endpoints. Unset, they refuse every request.
export function getCronSecret() {
  return process.env.CRON_SECRET || null;
}

// Online payments (PAY-07). Unset, patients pay in cash only. The stand-in
// "test" provider lets anyone pay without money, so it only loads on a
// developer's machine, never on any Vercel deployment (preview or
// production). docs/payments.md.
const paymentEnvSchema = z.object({
  PAYMENT_PROVIDER: z.literal("test"),
  PAYMENT_TEST_SECRET: z.string().min(32),
});

export type PaymentEnv = z.infer<typeof paymentEnvSchema>;

// Read once per server: settings don't change while it runs.
let paymentEnv: PaymentEnv | null | undefined;

export function getPaymentEnv(): PaymentEnv | null {
  if (paymentEnv === undefined) paymentEnv = readPaymentEnv();
  return paymentEnv;
}

function readPaymentEnv(): PaymentEnv | null {
  if (!process.env.PAYMENT_PROVIDER) return null;
  if (process.env.PAYMENT_PROVIDER === "test" && process.env.VERCEL) {
    console.error("The test payment provider is off on Vercel deployments.");
    return null;
  }

  const result = paymentEnvSchema.safeParse({
    PAYMENT_PROVIDER: process.env.PAYMENT_PROVIDER,
    PAYMENT_TEST_SECRET: process.env.PAYMENT_TEST_SECRET,
  });
  if (!result.success) {
    console.error(
      `Online payments are off: invalid payment settings.\n${z.prettifyError(result.error)}`,
    );
    return null;
  }

  return result.data;
}

// Optional TURN relay for video calls on networks that block direct
// connections. Without it calls use free public STUN servers only.
const turnEnvSchema = z.object({
  TURN_URLS: z.string().min(1),
  TURN_USERNAME: z.string().min(1),
  TURN_CREDENTIAL: z.string().min(1),
});

export function getTurnEnv() {
  const result = turnEnvSchema.safeParse({
    TURN_URLS: process.env.TURN_URLS,
    TURN_USERNAME: process.env.TURN_USERNAME,
    TURN_CREDENTIAL: process.env.TURN_CREDENTIAL,
  });

  return result.success ? result.data : null;
}

// AI assistant (AI-01). On Vercel the AI Gateway authenticates with the
// deployment's OIDC token, so the key is only needed on a developer's machine.
// Without either, the chat route answers that the assistant is unavailable.
export function getAiGatewayKey() {
  return process.env.AI_GATEWAY_API_KEY || null;
}

// Off until AI_ASSISTANT_ENABLED is "true", which waits for the live safety
// evaluation to pass (AI-05). A key alone doesn't open the assistant to patients.
export const isAssistantAvailable = () =>
  process.env.AI_ASSISTANT_ENABLED === "true" &&
  Boolean(getAiGatewayKey() || process.env.VERCEL);
