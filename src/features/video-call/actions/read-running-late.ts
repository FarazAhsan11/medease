"use server";

import { z } from "zod";

import { getRunningLate } from "@/features/video-call/data/call-appointment";

// Catch-up after the patient's live channel reconnects, when a "running late"
// message may have been missed. Runs in the background of a live call, so it
// never redirects; row level security limits it to the caller's own visits.
export async function readRunningLate(appointmentId: string) {
  const parsed = z.uuid().safeParse(appointmentId);
  if (!parsed.success) return null;
  return getRunningLate(parsed.data);
}
