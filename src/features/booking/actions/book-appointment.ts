"use server";

import { redirect } from "next/navigation";

import { patientRoutes } from "@/config/routes";
import { appointmentErrorState } from "@/features/appointments/lib/appointment-errors";
import { notifyAppointmentBooked } from "@/features/appointments/lib/appointment-notifications";
import {
  toAppointment,
  type AppointmentRow,
} from "@/features/appointments/lib/appointments";
import { bookAppointmentSchema } from "@/features/appointments/schemas/appointment";
import { getSessionUser } from "@/lib/auth/session";
import { setFlash } from "@/lib/flash.server";
import { withFormErrors } from "@/lib/form-action.server";
import { formError, validationError, type FormState } from "@/lib/form-state";
import {
  isRateLimited,
  RATE_LIMITED_MESSAGE,
  rateLimits,
} from "@/lib/rate-limit.server";
import { createClient } from "@/lib/supabase/server";

// The database function re-checks everything (role, slot, double booking);
// this action validates input and handles the response.
export const bookAppointment = withFormErrors(
  async (_previousState: FormState, formData: FormData) => {
    const parsed = bookAppointmentSchema.safeParse(
      Object.fromEntries(formData),
    );
    if (!parsed.success) return validationError(parsed.error);

    const user = await getSessionUser();
    if (user?.role !== "patient") {
      return formError(
        "Please log in with a patient account to book.",
        "not_patient",
      );
    }

    if (await isRateLimited(rateLimits.bookingUser, user.id)) {
      return formError(RATE_LIMITED_MESSAGE, "rate_limited");
    }

    const supabase = await createClient();
    const { data, error } = await supabase.rpc("book_appointment", {
      p_doctor_id: parsed.data.doctorId,
      p_starts_at: parsed.data.startsAt,
      p_reason: parsed.data.reason,
      p_care_recipient_id: parsed.data.careRecipientId,
    });
    if (error) return appointmentErrorState(error);

    const row = data as AppointmentRow & { doctor_email: string | null };
    // Copied from the account just now, so it's the current address.
    notifyAppointmentBooked(toAppointment(row), {
      patient: row.patient_email,
      doctor: row.doctor_email,
    });

    // Generic on purpose: the flash cookie is readable in the browser. The
    // appointments page shows the details.
    await setFlash("success", "Your appointment is booked.");
    redirect(patientRoutes.appointments);
  },
);
