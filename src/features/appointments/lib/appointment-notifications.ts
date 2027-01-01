import "server-only";

import { doctorRoutes, patientRoutes } from "@/config/routes";
import {
  bookingConfirmationEmail,
  cancellationEmail,
  newBookingEmail,
} from "@/features/appointments/emails/appointment-email-templates";
import type { Appointment } from "@/features/appointments/lib/appointments";
import { wantsEmail } from "@/features/notifications/lib/email-preferences.server";
import { getSiteUrl } from "@/lib/env.server";
import { sendMailAfterResponse } from "@/lib/mailer.server";

// The patient's booking and cancellation emails always go; the doctor can turn
// theirs off.
const doctorWants = (appointment: Appointment) => () =>
  wantsEmail(appointment.doctorId, "doctor_bookings");

// Where the emails go: each account's current address, which the database
// reads when it answers (FIX-11). The address copied onto the appointment is
// history and is never emailed after booking.
type Recipients = { patient: string | null; doctor: string | null };

export function notifyAppointmentBooked(
  appointment: Appointment,
  recipients: Recipients,
) {
  const siteUrl = getSiteUrl();
  sendMailAfterResponse([
    {
      to: recipients.patient,
      kind: "update",
      content: bookingConfirmationEmail(
        appointment,
        new URL(patientRoutes.appointments, siteUrl).toString(),
      ),
    },
    {
      to: recipients.doctor,
      kind: "update",
      content: newBookingEmail(
        appointment,
        new URL(doctorRoutes.appointments, siteUrl).toString(),
      ),
      wanted: doctorWants(appointment),
    },
  ]);
}

export function notifyAppointmentCancelled(
  appointment: Appointment,
  recipients: Recipients,
) {
  const siteUrl = getSiteUrl();
  // Tell whoever didn't cancel.
  sendMailAfterResponse([
    appointment.cancelledBy === "doctor"
      ? {
          to: recipients.patient,
          kind: "update",
          content: cancellationEmail(
            appointment,
            "patient",
            new URL(patientRoutes.findDoctor, siteUrl).toString(),
          ),
        }
      : {
          to: recipients.doctor,
          kind: "update",
          content: cancellationEmail(
            appointment,
            "doctor",
            new URL(doctorRoutes.appointments, siteUrl).toString(),
          ),
          wanted: doctorWants(appointment),
        },
  ]);
}
