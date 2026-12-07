import { z } from "zod";

const optionalNote = (max: number, message: string) =>
  z
    .string()
    .trim()
    .max(max, message)
    .optional()
    .transform((value) => value || null);

export const bookAppointmentSchema = z.object({
  doctorId: z.uuid("Pick a doctor first."),
  startsAt: z.iso.datetime({ offset: true, message: "Pick a time slot." }),
  reason: optionalNote(500, "Keep the reason under 500 characters."),
  // Empty means the account holder; otherwise one of their family members.
  careRecipientId: z
    .string()
    .optional()
    .transform((value) => value || null)
    .pipe(z.uuid("Choose who the visit is for.").nullable()),
});

export const cancelAppointmentSchema = z.object({
  appointmentId: z.uuid(),
  reason: optionalNote(500, "Keep the reason under 500 characters."),
});

export const appointmentOutcomeSchema = z.object({
  appointmentId: z.uuid(),
  outcome: z.enum(["completed", "no_show"]),
});

// Textareas send line breaks as CRLF; count each as one character, as the
// browser does.
const normaliseLineBreaks = (value: string) =>
  value.replace(/\r\n?/g, "\n").trim();

export const appointmentNotesSchema = z.object({
  appointmentId: z.uuid(),
  notes: z
    .string()
    .transform(normaliseLineBreaks)
    .pipe(z.string().max(5000, "Keep notes under 5,000 characters.")),
});

export const noteAddendumSchema = z.object({
  appointmentId: z.uuid(),
  body: z
    .string()
    .transform(normaliseLineBreaks)
    .pipe(
      z
        .string()
        .min(1, "Write the addendum first.")
        .max(2000, "Keep the addendum under 2,000 characters."),
    ),
});
