import "server-only";

import type { MetadataRoute } from "next";

import { indexablePaths } from "@/config/indexing";
import { legalRoutes, publicRoutes } from "@/config/routes";
import { legalDocuments } from "@/features/legal/data/legal-documents";
import { createPublicClient } from "@/lib/supabase/public";

type Sitemap = MetadataRoute.Sitemap;

// PostgREST returns at most 1,000 rows a request; one sitemap file holds
// 50,000 URLs. Labs and tests share one budget below that; past it the
// sitemap needs splitting (generateSitemaps).
const PAGE_SIZE = 1000;
const MAX_DYNAMIC_URLS = 45_000;
// Crawlers reach the database at most once an hour.
const REVALIDATE_SECONDS = 3600;

async function listIds(
  source: "lab_directory" | "lab_test_catalog",
  limit: number,
): Promise<string[]> {
  const supabase = createPublicClient({ revalidate: REVALIDATE_SECONDS });
  const ids: string[] = [];
  for (let from = 0; from < limit; from += PAGE_SIZE) {
    let query = supabase.from(source).select("id");
    // A test no lab offers yet has nothing to compare.
    if (source === "lab_test_catalog") query = query.gt("lab_count", 0);
    const { data, error } = await query
      .order("id")
      .range(from, Math.min(from + PAGE_SIZE, limit) - 1)
      .returns<{ id: string }[]>();
    if (error) throw new Error(`${source}: ${error.message}`);
    ids.push(...data.map((row) => row.id));
    if (data.length < PAGE_SIZE) break;
  }
  return ids;
}

function staticEntries(siteUrl: string): Sitemap {
  const pages: Sitemap = indexablePaths.map((path) => ({
    url: `${siteUrl}${path === "/" ? "" : path}`,
  }));
  const legal: Sitemap = legalDocuments.map((document) => {
    // "10 December 2026" read as that day in UTC, whatever the server zone.
    const updated = Date.parse(`${document.updated} UTC`);
    return {
      url: `${siteUrl}${legalRoutes.document(document.slug)}`,
      ...(Number.isNaN(updated) ? {} : { lastModified: new Date(updated) }),
    };
  });
  return [...pages, ...legal];
}

// Public pages, legal documents, listed labs and the tests labs offer. If the
// database can't be read, the static pages are still listed and nothing is
// cached, so the next request tries again.
export async function getSitemapEntries(siteUrl: string): Promise<Sitemap> {
  const entries = staticEntries(siteUrl);
  try {
    const labIds = await listIds("lab_directory", MAX_DYNAMIC_URLS);
    const testIds = await listIds(
      "lab_test_catalog",
      MAX_DYNAMIC_URLS - labIds.length,
    );
    return [
      ...entries,
      ...labIds.map((id) => ({ url: `${siteUrl}${publicRoutes.lab(id)}` })),
      ...testIds.map((id) => ({
        url: `${siteUrl}${publicRoutes.labTest(id)}`,
      })),
    ];
  } catch (error) {
    console.error(
      "sitemap: listing labs and tests failed",
      error instanceof Error ? error.message : error,
    );
    return entries;
  }
}
