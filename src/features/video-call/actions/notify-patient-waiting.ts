"use server";

import { z } from "zod";

import { errorText } from "@/lib/error-text";
import { isRateLimited, rateLimits } from "@/lib/rate-limit.server";
import { createClient } from "@/lib/supabase/server";

// CALL-06. The patient is in the call and the doctor isn't: the first time,
// the database sends the doctor a notice. Returns whether the doctor has been
// told, so the call screen only says so when it's true. Runs in the
// background of a live call, so it never redirects (no requireRole): the
// database checks the caller is this visit's patient past two-factor.
export async function notifyPatientWaiting(appointmentId: string) {
  const parsed = z.uuid().safeParse(appointmentId);
  if (!parsed.success) return false;

  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims.sub;
  if (!userId) return false;
  if (await isRateLimited(rateLimits.callNoticeUser, userId)) return false;

  const { error } = await supabase.rpc("notify_patient_waiting", {
    p_appointment_id: parsed.data,
  });
  if (error) {
    if (error.message !== "call_not_open") {
      console.error("Waiting notice failed:", error.code, errorText(error));
    }
    return false;
  }
  return true;
}
