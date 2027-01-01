"use server";

import { refresh } from "next/cache";

import { appointmentErrorState } from "@/features/appointments/lib/appointment-errors";
import { scheduleSchema } from "@/features/doctor-dashboard/schemas/schedule";
import { getSessionUser } from "@/lib/auth/session";
import { withFormErrors } from "@/lib/form-action.server";
import { formError, validationError, type FormState } from "@/lib/form-state";
import {
  isRateLimited,
  RATE_LIMITED_MESSAGE,
  rateLimits,
} from "@/lib/rate-limit.server";
import { createClient } from "@/lib/supabase/server";
import { parseRangesField } from "@/lib/weekly-hours";

export const saveSchedule = withFormErrors(
  async (_previousState: FormState, formData: FormData) => {
    const parsed = scheduleSchema.safeParse({
      ranges: parseRangesField(formData.get("ranges")),
      slotMinutes: formData.get("slotMinutes"),
      accepting: formData.get("accepting"),
      fee: formData.get("fee"),
    });
    if (!parsed.success) {
      const rangeError = parsed.error.issues.find(
        (issue) => issue.path[0] === "ranges",
      );
      return rangeError
        ? formError(rangeError.message, "invalid_schedule")
        : validationError(parsed.error);
    }

    const user = await getSessionUser();
    if (!user) {
      return formError(
        "Your session has expired. Please log in again.",
        "session_expired",
      );
    }
    if (await isRateLimited(rateLimits.settingsUser, user.id)) {
      return formError(RATE_LIMITED_MESSAGE, "rate_limited");
    }

    // The database function replaces the week in one transaction and checks
    // the caller is this doctor.
    const supabase = await createClient();
    const { error } = await supabase.rpc("save_doctor_schedule", {
      p_ranges: parsed.data.ranges,
      p_slot_minutes: parsed.data.slotMinutes,
      p_accepting: parsed.data.accepting,
      p_fee: parsed.data.fee,
    });
    if (error) return appointmentErrorState(error);

    refresh();
    return {
      status: "success",
      message: parsed.data.accepting
        ? "Schedule saved. Patients can book these hours now."
        : "Schedule saved. New bookings are paused.",
    };
  },
);
