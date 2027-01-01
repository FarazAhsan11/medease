import { withSentryConfig } from "@sentry/nextjs/config";
import { withBotId } from "botid/next/config";
import type { NextConfig } from "next";

import { noindexPaths } from "./src/config/indexing";

// CALL-03: without a relay, calls fail on many office and mobile networks.
// Failing the build keeps the deployment that already works online.
if (
  process.env.VERCEL_ENV === "production" &&
  !(process.env.TURN_KEY_ID && process.env.TURN_KEY_API_TOKEN)
) {
  throw new Error(
    "Set TURN_KEY_ID and TURN_KEY_API_TOKEN for production (docs/call-relay.md).",
  );
}

// OBS-01: error reports can only name our files and lines with the source maps,
// which are uploaded during the build and then deleted from it.
const uploadsSourceMaps = Boolean(
  process.env.SENTRY_AUTH_TOKEN &&
  process.env.SENTRY_ORG &&
  process.env.SENTRY_PROJECT,
);
if (process.env.NEXT_PUBLIC_SENTRY_DSN && !uploadsSourceMaps) {
  console.warn(
    "Error reports will show minified code: set SENTRY_AUTH_TOKEN, SENTRY_ORG and SENTRY_PROJECT (docs/error-tracking.md).",
  );
}

const isDev = process.env.NODE_ENV !== "production";

const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL
  ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).origin
  : "";
const realtime = supabase.replace(/^http/, "ws");

// Next's own inline scripts and styles need 'unsafe-inline'; nonces would make
// every page dynamic for little gain while nothing here renders user HTML.
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${supabase}`,
  "font-src 'self'",
  `connect-src 'self' ${supabase} ${realtime}${isDev ? " ws:" : ""}`,
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains",
  },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=()",
  },
];

// A verification code in the address is a key to a patient's document, so
// these pages never send it on to another site.
const verifyHeaders = [{ key: "Referrer-Policy", value: "no-referrer" }];

// Calls are the only thing that needs the camera and microphone.
const consultationPermissions = [
  {
    key: "Permissions-Policy",
    value: "camera=(self), microphone=(self), geolocation=()",
  },
];

// Signed-in areas and account flows stay out of search results (FIX-05). A
// header also covers redirects, which carry no meta tag.
const noindexHeaders = [{ key: "X-Robots-Tag", value: "noindex, nofollow" }];

const nextConfig: NextConfig = {
  async headers() {
    // When two rules match, the later one wins for a header they share.
    return [
      { source: "/:path*", headers: securityHeaders },
      {
        source: "/patient/consultation/:path*",
        headers: consultationPermissions,
      },
      {
        source: "/doctor/consultation/:path*",
        headers: consultationPermissions,
      },
      { source: "/verify/:path*", headers: verifyHeaders },
      ...noindexPaths.map((source) => ({ source, headers: noindexHeaders })),
    ];
  },
};

export default withSentryConfig(withBotId(nextConfig), {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: !uploadsSourceMaps,
  telemetry: false,
  // Only needed for tracing.
  suppressOnRouterTransitionStartWarning: true,
  sourcemaps: uploadsSourceMaps ? { delete: true } : { disable: true },
  // A failed upload makes reports harder to read; it mustn't stop a deploy.
  errorHandler: (error) => console.warn("Source map upload:", error.message),
  // Errors only, so nothing that serves tracing is added to the build.
  buildTimeInstrumentation: false,
  routeManifestInjection: false,
  bundleSizeOptimizations: {
    excludeDebugStatements: true,
    excludeTracing: true,
  },
});
