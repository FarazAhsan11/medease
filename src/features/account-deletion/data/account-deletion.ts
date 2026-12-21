import "server-only";

import { createClient } from "@/lib/supabase/server";

export type AccountDeletion = {
  deleteAfter: string;
  // Past the 14 days: the job is removing the account and it can't be undone.
  inProgress: boolean;
};

// The patient's own pending request, read through RLS.
export async function getAccountDeletion(
  userId: string,
): Promise<AccountDeletion | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("account_deletions")
    .select("delete_after")
    .eq("user_id", userId)
    .is("completed_at", null)
    .maybeSingle();

  if (error) {
    console.error("Reading the deletion request failed:", error.code);
    return null;
  }
  if (!data) return null;

  return {
    deleteAfter: data.delete_after,
    inProgress: new Date(data.delete_after).getTime() <= Date.now(),
  };
}
