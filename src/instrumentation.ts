import type { Instrumentation } from "next";

// Everything here runs in Node.js, `proxy.ts` included. Without an address to
// send to, the error tracking SDK isn't even loaded.
const tracksErrors =
  process.env.NEXT_RUNTIME === "nodejs" &&
  Boolean(process.env.NEXT_PUBLIC_SENTRY_DSN);

// Runs once when a server starts, before it handles requests. In production,
// refuse to start without the settings that email links depend on.
export async function register() {
  if (tracksErrors) {
    const { startServerErrorTracking } =
      await import("@/lib/error-tracking/server-sdk.server");
    startServerErrorTracking();
  }

  if (process.env.NODE_ENV !== "production") return;

  const { getSiteUrl } = await import("@/lib/env.server");
  getSiteUrl();
}

// Errors thrown by pages, route handlers, Server Actions and the proxy.
export const onRequestError: Instrumentation.onRequestError = async (
  ...args
) => {
  if (!tracksErrors) return;

  const { reportRequestError } =
    await import("@/lib/error-tracking/server-sdk.server");
  await reportRequestError(...args);
};
