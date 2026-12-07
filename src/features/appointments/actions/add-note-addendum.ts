"use server";

import { refresh } from "next/cache";

import { noteErrorMessages } from "@/features/appointments/lib/appointment-notes";
import { noteAddendumSchema } from "@/features/appointments/schemas/appointment";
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

// Once notes lock (14 days after the visit), the doctor adds dated addenda
// instead. They can't be changed or removed.
export const addNoteAddendum = withFormErrors(
  async (_previousState: FormState, formData: FormData) => {
    const parsed = noteAddendumSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return validationError(parsed.error);

    const user = await requireRole("doctor");
    if (await isRateLimited(rateLimits.visitRecordUser, user.id)) {
      return formError(RATE_LIMITED_MESSAGE, "rate_limited");
    }

    const supabase = await createClient();
    const { error } = await supabase.rpc("add_appointment_note_addendum", {
      p_appointment_id: parsed.data.appointmentId,
      p_body: parsed.data.body,
    });
    if (error) {
      return databaseErrorState(error, noteErrorMessages, "Adding an addendum");
    }

    refresh();
    return { status: "success", message: "Addendum added." };
  },
);
