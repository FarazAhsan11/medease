import "server-only";

import type { EmailProblem } from "@/features/email-delivery/lib/email-problem";
import { createClient } from "@/lib/supabase/server";

// Why the signed-in person gets few or no emails from us, or null.
export async function getMyEmailProblem(): Promise<EmailProblem | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_my_email_problem");
  if (error) console.error("Reading email status failed:", error.code);
  return error ? null : data;
}
