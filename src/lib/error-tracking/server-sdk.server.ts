import "server-only";

import {
  captureException,
  captureMessage,
  flush,
  init,
  withScope,
} from "@sentry/nextjs";
import type { Instrumentation } from "next";

import { getSharedOptions } from "./options";

const INTEGRATIONS = new Set([
  "EventFilters",
  "FunctionToString",
  "LinkedErrors",
  "Dedupe",
  "OnUncaughtException",
  "OnUnhandledRejection",
  "DistDirRewriteFrames",
]);

// Vercel can pause a function once it has answered. This keeps it running until
// the report is sent. Elsewhere the server keeps running, so there's no need.
// The same lookup as `waitUntil` in @vercel/functions.
function finishSending() {
  const context = (
    globalThis as {
      [key: symbol]:
        | { get?: () => { waitUntil?: (promise: Promise<unknown>) => void } }
        | undefined;
    }
  )[Symbol.for("@vercel/request-context")]?.get?.();

  context?.waitUntil?.(flush(2000));
}

export function startServerErrorTracking() {
  const { beforeSend, ...shared } = getSharedOptions(10);

  init({
    ...shared,
    // Only errors are wanted, so no OpenTelemetry.
    enableOpenTelemetrySetup: false,
    enableRuntimeChannelInjection: false,
    // Logged messages are grouped by their words, which name what failed.
    attachStacktrace: false,
    integrations: (defaults) =>
      defaults.filter(({ name }) => INTEGRATIONS.has(name)),
    beforeSend: (event) => {
      finishSending();
      return beforeSend(event);
    },
  });

  reportLoggedErrors();
}

// Failures we handle are logged with console.error and never thrown.
function reportLoggedErrors() {
  const log = console.error;

  console.error = (...args: unknown[]) => {
    log(...args);

    try {
      reportLogged(args);
    } catch {
      // Logging must never fail.
    }
  };
}

function reportLogged(args: unknown[]) {
  // Next marks the errors it logs for us with this sign, and passes the same
  // ones to `onRequestError`, which knows the route.
  if (String(args[0]).includes("⨯")) return;

  const error = args.find((arg) => arg instanceof Error);
  if (error) captureException(error);
  else captureMessage(args.map(String).join(" "), "error");
}

export const reportRequestError: Instrumentation.onRequestError = (
  error,
  request,
  context,
) => {
  const requestId = request.headers["x-vercel-id"];
  const digest = (error as { digest?: unknown } | null)?.digest;

  withScope((scope) => {
    scope.setTransactionName(`${request.method} ${context.routePath}`);
    scope.setTags({
      // The "Error reference" on the error page, and the id in Vercel's logs.
      digest: typeof digest === "string" ? digest : undefined,
      request_id: typeof requestId === "string" ? requestId : undefined,
      route_type: context.routeType,
    });
    captureException(error, { mechanism: { handled: false } });
  });
};
