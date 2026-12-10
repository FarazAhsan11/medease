import "server-only";

import { createClient } from "@supabase/supabase-js";

import { getPublicEnv } from "@/lib/env";

// Signed-out client for public data that can be shared by everyone, such as
// the sitemap. It reads no cookies and sees only what RLS allows a guest.
// With `revalidate`, Next keeps each response for that many seconds.
export function createPublicClient({
  revalidate,
}: { revalidate?: number } = {}) {
  const { NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY } =
    getPublicEnv();

  return createClient(
    NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      auth: { autoRefreshToken: false, persistSession: false },
      ...(revalidate === undefined
        ? {}
        : {
            global: {
              fetch: (input: RequestInfo | URL, init?: RequestInit) =>
                fetch(input, { ...init, next: { revalidate } }),
            },
          }),
    },
  );
}
