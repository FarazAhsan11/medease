"use server";

import { unstable_rethrow } from "next/navigation";
import type { ReactNode } from "react";

import { PatientsPanel } from "@/features/doctor-dashboard/components/patients-panel";
import { getDoctorPatients } from "@/features/doctor-dashboard/data/doctor-lists";
import { PATIENTS_PER_PAGE } from "@/features/doctor-dashboard/lib/practice";
import { patientSearchSchema } from "@/features/doctor-dashboard/schemas/patient-search";
import { requireRole } from "@/lib/auth/session";
import { errorText } from "@/lib/error-text";
import { getUnexpectedErrorMessage } from "@/lib/errors";
import {
  isRateLimited,
  RATE_LIMITED_MESSAGE,
  rateLimits,
} from "@/lib/rate-limit.server";

export type PatientSearchResult =
  | { error: string }
  | {
      error?: undefined;
      panel: ReactNode;
      total: number;
      page: number;
      totalPages: number;
    };

// A Server Action rather than a GET form, so the name, email or phone number
// travels in the request body and never lands in an address, the browser's
// history or a server log (PRV-01).
export async function searchPatients(
  input: unknown,
): Promise<PatientSearchResult> {
  const parsed = patientSearchSchema.safeParse(input);
  if (!parsed.success) return { error: "Check your search and try again." };

  const user = await requireRole("doctor");
  if (await isRateLimited(rateLimits.patientSearchUser, user.id)) {
    return { error: RATE_LIMITED_MESSAGE };
  }

  const { query, accountId } = parsed.data;
  let { page } = parsed.data;
  try {
    let found = await getDoctorPatients(query, page, accountId);
    // A page past the end, after fewer people matched than before.
    if (found.patients.length === 0 && page > 1) {
      page = 1;
      found = await getDoctorPatients(query, page, accountId);
    }
    const { patients, total } = found;
    return {
      panel: <PatientsPanel patients={patients} searching />,
      total,
      page,
      totalPages: Math.ceil(total / PATIENTS_PER_PAGE),
    };
  } catch (error) {
    unstable_rethrow(error);
    console.error("Searching patients failed:", errorText(error));
    return { error: getUnexpectedErrorMessage(error) };
  }
}
