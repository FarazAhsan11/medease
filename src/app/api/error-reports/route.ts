import { handleTunnelRequest } from "@sentry/nextjs";

import { SENTRY_DSN } from "@/lib/error-tracking/dsn";
import { isIpRateLimited, rateLimits } from "@/lib/rate-limit.server";

// A report is a few kilobytes: no variables, page content or code.
const MAX_REPORT_LENGTH = 100_000;

// OBS-01. Passes a browser's error report to Sentry, already scrubbed
// (`scrubEvent`). Goes through us so Sentry never sees the person's IP address
// or cookies, and only for our own project's address.
export async function POST(request: Request) {
  if (!SENTRY_DSN) return new Response(null, { status: 404 });
  if (Number(request.headers.get("content-length")) > MAX_REPORT_LENGTH)
    return new Response(null, { status: 413 });
  if (await isIpRateLimited(rateLimits.errorReportIp))
    return new Response(null, { status: 429 });

  const report = await request.arrayBuffer();
  if (report.byteLength > MAX_REPORT_LENGTH)
    return new Response(null, { status: 413 });

  return handleTunnelRequest(
    new Request(request.url, {
      method: "POST",
      body: report,
      headers: { "Content-Length": String(report.byteLength) },
    }),
    { allowedDsns: [SENTRY_DSN] },
  );
}
