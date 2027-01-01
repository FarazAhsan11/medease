"use server";

import { refresh } from "next/cache";

import { appointmentErrorState } from "@/features/appointments/lib/appointment-errors";
import { notifyAppointmentCancelled } from "@/features/appointments/lib/appointment-notifications";
import {
  toAppointment,
  type AppointmentRow,
} from "@/features/appointments/lib/appointments";
import { cancelAppointmentSchema } from "@/features/appointments/schemas/appointment";
import { getSessionUser } from "@/lib/auth/session";
import { withFormErrors } from "@/lib/form-action.server";
import { formError, validationError, type FormState } from "@/lib/form-state";
import {
  isRateLimited,
  RATE_LIMITED_MESSAGE,
  rateLimits,
} from "@/lib/rate-limit.server";
import { createClient } from "@/lib/supabase/server";

// Patients and doctors both cancel through here; the database checks the
// caller owns the appointment and that it hasn't started.
export const cancelAppointment = withFormErrors(
  async (_previousState: FormState, formData: FormData) => {
    const parsed = cancelAppointmentSchema.safeParse(
      Object.fromEntries(formData),
    );
    if (!parsed.success) return validationError(parsed.error);

    const user = await getSessionUser();
    if (!user) {
      return formError(
        "Your session has expired. Please log in again.",
        "session_expired",
      );
    }
    if (await isRateLimited(rateLimits.bookingCancelUser, user.id)) {
      return formError(RATE_LIMITED_MESSAGE, "rate_limited");
    }

    const supabase = await createClient();
    const { data, error } = await supabase.rpc("cancel_appointment", {
      p_appointment_id: parsed.data.appointmentId,
      p_reason: parsed.data.reason,
    });
    if (error) return appointmentErrorState(error);

    const row = data as AppointmentRow & {
      doctor_email: string | null;
      patient_account_email: string | null;
    };
    notifyAppointmentCancelled(toAppointment(row), {
      patient: row.patient_account_email,
      doctor: row.doctor_email,
    });

    refresh();
    return { status: "success", message: "The appointment was cancelled." };
  },
);
