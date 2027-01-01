import { isNetworkError } from "@/lib/errors";

import { SENTRY_DSN } from "./dsn";

/** Sends an unexpected browser error to error tracking, without health data. */
export async function reportClientError(error: unknown) {
  // Someone's connection dropping isn't a fault, and couldn't be sent anyway.
  if (!SENTRY_DSN || isNetworkError(error)) return;

  try {
    const { captureException } = await import("./browser-sdk");
    captureException(error, { mechanism: { handled: false } });
  } catch {
    // Reporting must never cause an error of its own.
  }
}

/** Reports errors nothing else caught, from the moment the page loads. */
export function watchClientErrors() {
  if (!SENTRY_DSN) return;

  window.addEventListener("error", ({ error }) => {
    if (error) void reportClientError(error);
  });
  window.addEventListener("unhandledrejection", ({ reason }) => {
    void reportClientError(reason);
  });
}
