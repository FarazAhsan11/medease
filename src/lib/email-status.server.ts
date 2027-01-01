import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

// Called when someone opens a link we emailed them: the address works, so a past
// bounce no longer counts (NTF-04). Never stops what the person is doing.
export async function markEmailWorking(email: string | undefined) {
  if (!email) return;
  const { error } = await createAdminClient().rpc("mark_email_working", {
    p_email: email,
  });
  if (error) console.error("Clearing an email bounce failed:", error.code);
}
