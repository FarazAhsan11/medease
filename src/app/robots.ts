import type { MetadataRoute } from "next";
import { connection } from "next/server";

import { disallowedPaths } from "@/config/indexing";
import { getSiteUrl } from "@/lib/env.server";

// Private pages are kept out of search by a noindex header (next.config.ts),
// not here: a page blocked in robots.txt is never fetched, so its noindex
// would never be seen. Built per request, so SITE_URL is read at run time.
export default async function robots(): Promise<MetadataRoute.Robots> {
  await connection();
  return {
    rules: { userAgent: "*", allow: "/", disallow: [...disallowedPaths] },
    sitemap: `${getSiteUrl()}/sitemap.xml`,
  };
}
