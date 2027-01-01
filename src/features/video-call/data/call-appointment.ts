import "server-only";

import { getAppointment } from "@/features/appointments/data/appointments";
import type { RunningLate } from "@/features/video-call/lib/running-late";
import { errorText } from "@/lib/error-text";
import { createClient } from "@/lib/supabase/server";

// The appointment behind a call page. Row level security returns it only to
// its own patient and doctor.
export async function getCallAppointment(appointmentId: string) {
  return getAppointment(appointmentId);
}

// The doctor's latest "running late" message for this visit (CALL-06). Only
// a nice-to-have on the call page, so a failed read shows none rather than
// stopping the call.
export async function getRunningLate(
  appointmentId: string,
): Promise<RunningLate | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("appointments")
    .select("running_late_minutes, running_late_at")
    .eq("id", appointmentId)
    .maybeSingle();
  if (error) {
    console.error("Running late read failed:", error.code, errorText(error));
    return null;
  }
  if (!data?.running_late_minutes || !data.running_late_at) return null;
  return { minutes: data.running_late_minutes, sentAt: data.running_late_at };
}
