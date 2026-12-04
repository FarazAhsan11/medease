import { z } from "zod";

import {
  CERTIFICATE_KINDS,
  MAX_REMARK,
} from "@/features/certificates/lib/certificates";

const optionalDate = z
  .union([z.iso.date("Pick a valid date."), z.literal("")])
  .optional()
  .transform((value) => value || null);

// The date rules themselves are checked by issue_medical_certificate, which
// knows the visit day in the clinic's timezone.
export const issueCertificateSchema = z
  .object({
    appointmentId: z.uuid(),
    kind: z.enum(CERTIFICATE_KINDS, "Choose the kind of certificate."),
    startsOn: z.iso.date("Pick a start date."),
    endsOn: optionalDate,
    remark: z
      .string()
      .trim()
      .max(MAX_REMARK, `Keep the remark under ${MAX_REMARK} characters.`)
      .optional()
      .transform((value) => value || null),
  })
  .refine((value) => value.kind !== "sick_leave" || value.endsOn, {
    message: "Pick the last day of leave.",
    path: ["endsOn"],
  })
  .refine((value) => !value.endsOn || value.endsOn >= value.startsOn, {
    message: "The last day can't be before the first.",
    path: ["endsOn"],
  })
  // Fitness has no end date; ignore one left in the hidden field.
  .transform((value) =>
    value.kind === "fitness" ? { ...value, endsOn: null } : value,
  );

export const cancelCertificateSchema = z.object({
  certificateId: z.uuid(),
  reason: z
    .string()
    .trim()
    .min(1, "Tell the patient why you're cancelling it.")
    .max(500, "Keep the reason under 500 characters."),
});
