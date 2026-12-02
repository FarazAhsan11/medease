import "server-only";

import type { LabBookingStatus } from "@/features/lab-booking/lib/lab-bookings";
import { createClient } from "@/lib/supabase/server";

export type LabCollection = "lab" | "home";

export type LabDayCount = {
  collection: LabCollection;
  status: LabBookingStatus;
  count: number;
};

// Everything the lab overview counts (LAB-09), from get_lab_overview, scoped
// to what the member may see. Fields a role can't act on are null.
export type LabOverview = {
  day: LabDayCount[];
  toCollect: number;
  recollectionNeeded: number;
  inLab: number;
  overdue: number | null;
  unassigned: number | null;
  toSign: number | null;
  oldestToSignAt: string | null;
};

export async function getLabOverview(day: string): Promise<LabOverview> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .rpc("get_lab_overview", { p_day: day })
    .single<{
      day_counts: LabDayCount[];
      to_collect: number;
      recollection_needed: number;
      in_lab: number;
      overdue: number | null;
      unassigned: number | null;
      to_sign: number | null;
      oldest_to_sign_at: string | null;
    }>();

  if (error) throw new Error(`get_lab_overview: ${error.message}`);
  return {
    day: data.day_counts,
    toCollect: data.to_collect,
    recollectionNeeded: data.recollection_needed,
    inLab: data.in_lab,
    overdue: data.overdue,
    unassigned: data.unassigned,
    toSign: data.to_sign,
    oldestToSignAt: data.oldest_to_sign_at,
  };
}
