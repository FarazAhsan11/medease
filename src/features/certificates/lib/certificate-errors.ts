import {
  certificateBlockMessages,
  FITNESS_AHEAD_DAYS,
  SICK_LEAVE_BACKDATE_DAYS,
  SICK_LEAVE_MAX_DAYS,
} from "@/features/certificates/lib/certificates";

// The certificate functions in the database raise these short codes.
export const certificateErrorMessages: Record<string, string> = {
  not_doctor: "Only doctors can issue medical certificates.",
  appointment_not_found: "We couldn't find that appointment.",
  appointment_cancelled: certificateBlockMessages.cancelled,
  appointment_no_show: certificateBlockMessages.no_show,
  certificate_not_started: certificateBlockMessages.not_started,
  certificate_window_closed: certificateBlockMessages.window_closed,
  invalid_certificate: `Check the dates: sick leave starts at most ${SICK_LEAVE_BACKDATE_DAYS} days before the visit and lasts up to ${SICK_LEAVE_MAX_DAYS} days; fitness to resume starts within ${FITNESS_AHEAD_DAYS} days of it.`,
  certificate_exists:
    "This appointment already has a certificate. Cancel it first to issue a new one.",
  certificate_not_found: "We couldn't find that certificate.",
  certificate_not_active:
    "This certificate was already cancelled. Refresh the page to see it.",
  reason_required: "Tell the patient why you're cancelling it.",
};
