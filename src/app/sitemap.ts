import type { MetadataRoute } from "next";
import { connection } from "next/server";

import { getSitemapEntries } from "@/features/seo/data/sitemap-entries";
import { getSiteUrl } from "@/lib/env.server";

// Built per request, so the build needs neither SITE_URL nor the database;
// the database reads behind it are cached for an hour.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection();
  return getSitemapEntries(getSiteUrl());
}
