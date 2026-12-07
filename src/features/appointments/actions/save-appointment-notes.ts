"use server";

import { refresh } from "next/cache";

import { noteErrorMessages } from "@/features/appointments/lib/appointment-notes";
import { appointmentNotesSchema } from "@/features/appointments/schemas/appointment";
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

// Notes are private to the doctor. The database checks the appointment is
// theirs and still open (14 days from the start), and keeps every version.
export const saveAppointmentNotes = withFormErrors(
  async (_previousState: FormState, formData: FormData) => {
    const parsed = appointmentNotesSchema.safeParse(
      Object.fromEntries(formData),
    );
    if (!parsed.success) return validationError(parsed.error);

    const user = await requireRole("doctor");
    if (await isRateLimited(rateLimits.visitRecordUser, user.id)) {
      return formError(RATE_LIMITED_MESSAGE, "rate_limited");
    }

    const supabase = await createClient();
    const { error } = await supabase.rpc("save_appointment_notes", {
      p_appointment_id: parsed.data.appointmentId,
      p_notes: parsed.data.notes,
    });
    if (error) {
      return databaseErrorState(error, noteErrorMessages, "Saving notes");
    }

    refresh();
    return { status: "success", message: "Notes saved." };
  },
);
