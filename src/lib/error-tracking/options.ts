import type { ErrorEvent } from "@sentry/nextjs";

import { createBudget } from "./budget";
import { SENTRY_DSN } from "./dsn";
import { scrubEvent } from "./scrub";

// Shared by the browser and the server. Errors only: no tracing, session
// replay, logs or breadcrumbs, which record what a person does and sees.
export function getSharedOptions(maxPerMinute: number) {
  const hasBudget = createBudget(maxPerMinute);

  return {
    dsn: SENTRY_DSN,
    maxBreadcrumbs: 0,
    // `scrubEvent` is what decides; this stops most of it being collected.
    dataCollection: {
      userInfo: false,
      cookies: false,
      // The browser and its version, to tell where an error happens.
      httpHeaders: { request: { allow: ["user-agent"] }, response: false },
      httpBodies: [],
      urlQueryParams: false,
      genAI: { inputs: false, outputs: false },
      databaseQueryData: false,
      stackFrameVariables: false,
      frameContextLines: 0,
    },
    beforeSend: (event: ErrorEvent) => {
      const report = scrubEvent(event);
      const cause = report.exception?.values?.at(-1);
      // Scrubbed, so the same failure for another person counts as a repeat.
      const error = `${report.message} ${cause?.type} ${cause?.value}`;
      return hasBudget(error) ? report : null;
    },
  };
}
