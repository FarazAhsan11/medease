import { captureException, init } from "@sentry/nextjs";

import { getSharedOptions } from "./options";

// Loaded by `report-client-error.ts` after the first error, so most visitors
// never download it.
const INTEGRATIONS = new Set([
  "EventFilters",
  "FunctionToString",
  "LinkedErrors",
  "Dedupe",
  "HttpContext",
  "NextjsClientStackFrameNormalization",
]);

init({
  ...getSharedOptions(10),
  // Our own route, so ad blockers and the CSP don't stop reports and Sentry
  // never sees the person's IP address.
  tunnel: "/api/error-reports",
  integrations: (defaults) =>
    defaults.filter(({ name }) => INTEGRATIONS.has(name)),
  // Browser extensions, noise that isn't a fault, and Safari's words for a
  // dropped connection.
  denyUrls: [/^[\w-]+-extension:/],
  ignoreErrors: [/^ResizeObserver loop/, /^Script error\.?$/, /^Load failed/],
});

export { captureException };
