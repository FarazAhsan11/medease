// What search engines may index (FIX-05). Imported by next.config.ts, so no
// path aliases here.

// Public pages that stand on their own. Lab and test pages are added to the
// sitemap from the database.
export const indexablePaths = [
  "/",
  "/about",
  "/contact",
  "/find-doctor",
  "/lab-tests",
  "/talk-to-ai",
  "/medicines",
  "/legal",
] as const;

// Pages that answer every visitor with `X-Robots-Tag: noindex`: signed-in
// areas, sign-in and account flows, and pages opened from an email or a code.
// They stay crawlable on purpose: a page blocked in robots.txt is never
// fetched, so its noindex is never seen and the bare address can still be
// listed. `:path*` also matches the path itself.
export const noindexPaths = [
  "/patient/:path*",
  "/doctor/:path*",
  "/lab/:path*",
  "/admin/:path*",
  "/consent",
  "/two-factor",
  "/login/:path*",
  "/register/:path*",
  "/forgot-password",
  "/reset-password",
  "/lab-invite",
  "/unsubscribe",
  "/verify/:path*",
  "/test-checkout",
] as const;

// Route handlers with no page to index; crawlers have no reason to call them.
export const disallowedPaths = ["/api/", "/auth/"] as const;
