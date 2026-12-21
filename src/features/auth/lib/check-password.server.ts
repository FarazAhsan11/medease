import "server-only";

import { createClient as createPlainClient } from "@supabase/supabase-js";

import { getPublicEnv } from "@/lib/env";

// Confirms the signed-in person's password on a throwaway client, because
// signing in on the session's own client would swap a two-factor session for a
// password-only one. Returns Supabase's error, or null when it matches.
export async function checkPassword(email: string, password: string) {
  const env = getPublicEnv();
  const client = createPlainClient(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    { auth: { autoRefreshToken: false, persistSession: false } },
  );

  const { error } = await client.auth.signInWithPassword({ email, password });
  if (!error) await client.auth.signOut({ scope: "local" });

  return error;
}
