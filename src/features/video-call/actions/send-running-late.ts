"use server";

import { runningLateSchema } from "@/features/video-call/schemas/running-late";
import { requireRole } from "@/lib/auth/session";
import { databaseErrorState } from "@/lib/database-errors";
import { withFormErrors } from "@/lib/form-action.server";
import { formError, validationError, type FormState } from "@/lib/form-state";
import {
  isRateLimited,
  RATE_LIMITED_MESSAGE,
  rateLimits,
} from "@/lib/rate-limit.server";
import { createClient } from "@/lib/supabase/server";

const messages: Record<string, string> = {
  not_found: "We couldn't find that appointment.",
  not_booked: "This appointment isn't booked anymore.",
  not_now:
    "You can send this from 30 minutes before the appointment until its call closes.",
  invalid_minutes: "Choose how late you'll be.",
};

// CALL-06. The database checks the doctor, the visit and the time, keeps the
// message on the visit and tells the patient.
export const sendRunningLate = withFormErrors(
  async (_previousState: FormState, formData: FormData) => {
    const parsed = runningLateSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return validationError(parsed.error);

    const user = await requireRole("doctor");
    if (await isRateLimited(rateLimits.callNoticeUser, user.id)) {
      return formError(RATE_LIMITED_MESSAGE, "rate_limited");
    }

    const supabase = await createClient();
    const { error } = await supabase.rpc("send_running_late", {
      p_appointment_id: parsed.data.appointmentId,
      p_minutes: parsed.data.minutes,
    });
    if (error) return databaseErrorState(error, messages, "Running late");

    return {
      status: "success",
      message: `Sent. Your patient sees you're running about ${parsed.data.minutes} minutes late.`,
    };
  },
);
