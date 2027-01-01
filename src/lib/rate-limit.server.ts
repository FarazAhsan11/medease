import "server-only";

import { getClientIp, hashIdentifier } from "@/lib/request-identity.server";
import { createAdminClient } from "@/lib/supabase/admin";

type RateLimit = { name: string; limit: number; windowSeconds: number };

const FIFTEEN_MINUTES = 15 * 60;
const ONE_HOUR = 60 * 60;

export const rateLimits = {
  // One address retyping a password, and one network trying many accounts.
  signInAccount: {
    name: "sign-in-account",
    limit: 10,
    windowSeconds: FIFTEEN_MINUTES,
  },
  signInIp: { name: "sign-in-ip", limit: 30, windowSeconds: FIFTEEN_MINUTES },
  signUpIp: { name: "sign-up-ip", limit: 10, windowSeconds: ONE_HOUR },
  passwordResetIp: { name: "reset-ip", limit: 10, windowSeconds: ONE_HOUR },
  resendConfirmationIp: {
    name: "resend-ip",
    limit: 10,
    windowSeconds: ONE_HOUR,
  },
  contactIp: { name: "contact-ip", limit: 5, windowSeconds: ONE_HOUR },
  unsubscribeIp: { name: "unsubscribe-ip", limit: 20, windowSeconds: ONE_HOUR },
  twoFactorCode: {
    name: "2fa-code",
    limit: 10,
    windowSeconds: FIFTEEN_MINUTES,
  },
  recoveryCode: {
    name: "2fa-recovery",
    limit: 5,
    windowSeconds: FIFTEEN_MINUTES,
  },
  // Each call hands out signed upload links for one batch of files; counted
  // per account, which is always signed in.
  uploadUser: { name: "upload-user", limit: 20, windowSeconds: ONE_HOUR },
  // A lab sending its verification details, with or without a new file, or a
  // doctor sending documents or a signature.
  verificationUser: {
    name: "verification-user",
    limit: 20,
    windowSeconds: ONE_HOUR,
  },
  // Per account: generous for a real conversation, a stop for a script.
  messageUser: { name: "message-user", limit: 200, windowSeconds: ONE_HOUR },
  // Marking read follows the messages that arrive, which the limit above caps.
  messageReadUser: {
    name: "message-read-user",
    limit: 600,
    windowSeconds: ONE_HOUR,
  },
  // A lab editing its test catalog, home collection setup or profile
  // (details, branches, accreditations): each switch flipped is one write.
  catalogUser: { name: "catalog-user", limit: 300, windowSeconds: ONE_HOUR },
  // A patient saving or deleting a saved address.
  addressUser: { name: "address-user", limit: 60, windowSeconds: ONE_HOUR },
  // A patient booking lab tests: a family's needs, not a script's.
  labBookingUser: {
    name: "lab-booking-user",
    limit: 20,
    windowSeconds: ONE_HOUR,
  },
  // A patient cancelling or moving their lab bookings. Each booking moves at
  // most 3 times; this stops a script cycling bookings to hold windows.
  labBookingChangeUser: {
    name: "lab-booking-change-user",
    limit: 30,
    windowSeconds: ONE_HOUR,
  },
  // Opening a checkout: a few tries per booking, at most 20 bookings held.
  paymentStartUser: {
    name: "payment-start-user",
    limit: 30,
    windowSeconds: ONE_HOUR,
  },
  // A lab moving bookings along: a busy day is a few hundred moves.
  labBookingMoveUser: {
    name: "lab-booking-move-user",
    limit: 600,
    windowSeconds: ONE_HOUR,
  },
  // A lab printing sample labels (LAB-16): one print per booking, reprints
  // when a label is spoiled.
  labSampleLabelUser: {
    name: "lab-sample-label-user",
    limit: 600,
    windowSeconds: ONE_HOUR,
  },
  // A lab asking for report upload links. Separate from uploadUser, which is
  // sized for a person's own files: a lab publishes a report per booking, a
  // few hundred on a busy day.
  labReportUploadUser: {
    name: "lab-report-upload-user",
    limit: 300,
    windowSeconds: ONE_HOUR,
  },
  // A doctor ordering, changing or cancelling lab tests: a full clinic day
  // with room for edits.
  labOrderUser: { name: "lab-order-user", limit: 120, windowSeconds: ONE_HOUR },
  // A doctor reviewing or commenting on lab results (LAB-08).
  labResultUser: {
    name: "lab-result-user",
    limit: 120,
    windowSeconds: ONE_HOUR,
  },
  // A lab admin inviting, re-inviting, changing or removing staff (LAB-07).
  // Each invite creates an account and sends an email.
  labStaffUser: { name: "lab-staff-user", limit: 30, windowSeconds: ONE_HOUR },
  // Starting a conversation, or a doctor extending or closing one.
  conversationUser: {
    name: "conversation-user",
    limit: 60,
    windowSeconds: ONE_HOUR,
  },
  // Checking a printed prescription, certificate or lab report code: a pharmacy counter
  // checks many in a day; a script guessing codes gets nowhere.
  verifyIp: { name: "verify-ip", limit: 120, windowSeconds: ONE_HOUR },
  // A doctor saving visit notes, adding addenda or marking outcomes (APT-03,
  // FIX-13, FIX-14): a full clinic day of saves with room for edits.
  visitRecordUser: {
    name: "visit-record-user",
    limit: 300,
    windowSeconds: ONE_HOUR,
  },
  // A doctor issuing or cancelling medical certificates (RX-05).
  certificateUser: {
    name: "certificate-user",
    limit: 60,
    windowSeconds: ONE_HOUR,
  },
  // A patient telling the doctor they're waiting, or a doctor sending
  // "running late" (CALL-06): a few per visit across a full clinic day.
  callNoticeUser: {
    name: "call-notice-user",
    limit: 120,
    windowSeconds: ONE_HOUR,
  },
  // Relay credentials for a call (CALL-03): one per join, rejoin or retry.
  callRelayUser: {
    name: "call-relay-user",
    limit: 60,
    windowSeconds: ONE_HOUR,
  },
  // AUTH-05. Asking for or undoing account deletion; each ask checks the
  // password, so keep guessing slow.
  accountDeletionUser: {
    name: "account-deletion-user",
    limit: 10,
    windowSeconds: ONE_HOUR,
  },
  // An admin taking, answering or closing support tickets (ADM-11); each reply
  // sends an email.
  supportAdminUser: {
    name: "support-admin-user",
    limit: 120,
    windowSeconds: ONE_HOUR,
  },
  // Turning emails back on after a bounce or spam report (NTF-04). The database
  // also allows it only once a day.
  emailResumeUser: {
    name: "email-resume-user",
    limit: 10,
    windowSeconds: ONE_HOUR,
  },
  // Browser error reports (OBS-01). Many people can share one mobile network
  // address.
  errorReportIp: {
    name: "error-report-ip",
    limit: 120,
    windowSeconds: ONE_HOUR,
  },
  // A patient booking visits (APT-01): each one emails them and the doctor.
  bookingUser: { name: "booking-user", limit: 20, windowSeconds: ONE_HOUR },
  // Cancelling visits (APT-02), which emails both sides. Sized for a doctor
  // clearing a full day.
  bookingCancelUser: {
    name: "booking-cancel-user",
    limit: 60,
    windowSeconds: ONE_HOUR,
  },
  // A doctor issuing, editing or cancelling prescriptions (RX-01); each one
  // emails the patient.
  prescriptionUser: {
    name: "prescription-user",
    limit: 120,
    windowSeconds: ONE_HOUR,
  },
  // Anyone changing their own settings: profile, family, hours, time off,
  // reminders, email choices, consents, two-factor.
  settingsUser: { name: "settings-user", limit: 60, windowSeconds: ONE_HOUR },
  // A patient filing or deleting documents. Each upload link allows one save.
  documentUser: { name: "document-user", limit: 60, windowSeconds: ONE_HOUR },
  // Changing a password asks for the current one, so keep guessing slow.
  passwordChangeUser: {
    name: "password-change-user",
    limit: 10,
    windowSeconds: FIFTEEN_MINUTES,
  },
  // Opening a link from our emails: confirm an address, reset a password,
  // accept a lab invitation. The token can't be guessed; this stops a flood.
  emailLinkIp: { name: "email-link-ip", limit: 60, windowSeconds: ONE_HOUR },
  // An admin deciding on doctors, signatures, labs and accreditations; most
  // decisions send an email.
  reviewAdminUser: {
    name: "review-admin-user",
    limit: 120,
    windowSeconds: ONE_HOUR,
  },
  // Opening the bell, or a notification in it.
  notificationReadUser: {
    name: "notification-read-user",
    limit: 600,
    windowSeconds: ONE_HOUR,
  },
  // A doctor searching their own patients; each page of results is one.
  patientSearchUser: {
    name: "patient-search-user",
    limit: 300,
    windowSeconds: ONE_HOUR,
  },
  // A call starting or ending, once per join.
  callEventUser: {
    name: "call-event-user",
    limit: 120,
    windowSeconds: ONE_HOUR,
  },
  // Accepting the AI assistant notice: once per version, so a few is plenty.
  aiNoticeUser: { name: "ai-notice-user", limit: 10, windowSeconds: ONE_HOUR },
  // AI-03. Each message to the AI assistant costs a model call: a few
  // conversations a day are plenty, and the hourly cap stops a script early.
  aiMessageHour: {
    name: "ai-message-hour",
    limit: 30,
    windowSeconds: ONE_HOUR,
  },
  aiMessageDay: {
    name: "ai-message-day",
    limit: 60,
    windowSeconds: 24 * ONE_HOUR,
  },
} as const satisfies Record<string, RateLimit>;

export const RATE_LIMITED_MESSAGE =
  "Too many attempts. Please wait a few minutes and try again.";

// Counts this attempt and says whether it's over the limit. The identifier is
// hashed, so the table never holds an email or an IP address.
//
// If the check itself fails, the request goes through: a database hiccup
// shouldn't lock every patient out of signing in, and Supabase Auth has its own
// limits behind this one.
export async function isRateLimited(rule: RateLimit, identifier: string) {
  const { data, error } = await createAdminClient().rpc("hit_rate_limit", {
    p_bucket: `${rule.name}:${hashIdentifier(identifier)}`,
    p_limit: rule.limit,
    p_window_seconds: rule.windowSeconds,
  });

  if (error) {
    console.error("Rate limit check failed:", error.code);
    return false;
  }

  return data === false;
}

export async function isIpRateLimited(rule: RateLimit) {
  return isRateLimited(rule, await getClientIp());
}
