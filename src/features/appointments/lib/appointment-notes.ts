// A doctor's private notes on a visit, with their history (FIX-14). Safe to
// import from client components.

import type { Appointment } from "@/features/appointments/lib/appointments";

export type NoteAddendum = {
  id: string;
  body: string;
  createdAt: string;
};

export type AppointmentNote = {
  text: string;
  updatedAt: string;
  // Saved versions, the first included. More than one means it was edited.
  versionCount: number;
  addenda: NoteAddendum[];
};

export type NoteHistoryEntry = NoteAddendum & {
  kind: "version" | "addendum";
};

// The note can be edited until 14 days after the visit starts, the same window
// as a prescription; then only addenda. Keep in sync with
// save_appointment_notes and add_appointment_note_addendum.
export const NOTES_EDIT_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

export const notesLockAt = (appointment: Appointment) =>
  Date.parse(appointment.startsAt) + NOTES_EDIT_DAYS * DAY_MS;

export const areNotesLocked = (appointment: Appointment, now = Date.now()) =>
  now > notesLockAt(appointment);

export const hasNoteHistory = (note: AppointmentNote | null) =>
  Boolean(note && (note.versionCount > 1 || note.addenda.length > 0));

export const ADDENDUM_MAX_LENGTH = 2000;
export const NOTES_MAX_LENGTH = 5000;

// Codes raised by the notes functions.
export const noteErrorMessages: Record<string, string> = {
  not_doctor: "Only doctors can add notes.",
  appointment_not_found: "We couldn't find that appointment.",
  appointment_cancelled:
    "This appointment was cancelled, so it takes no notes.",
  notes_locked:
    "These notes are locked 14 days after the visit. Add an addendum instead.",
  notes_still_open:
    "You can still edit the notes themselves. Addenda open 14 days after the visit.",
  invalid_notes: "Keep notes under 5,000 characters.",
  invalid_addendum: "Write the addendum in 1 to 2,000 characters.",
};
