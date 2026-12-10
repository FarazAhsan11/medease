import { z } from "zod";

import {
  birthDateSchema,
  medicalProfileShape,
  optionalText,
  requiredText,
} from "@/features/medical-profile/schemas/medical-profile";
import { optionalPhoneSchema, phoneSchema } from "@/lib/phone";

export const patientProfileSchema = z.object({
  firstName: requiredText("Enter your first name.", 60),
  lastName: requiredText("Enter your last name.", 60),
  phone: phoneSchema,
  dateOfBirth: z
    .string()
    .trim()
    .transform((value) => value || null)
    .pipe(birthDateSchema.nullable()),
  ...medicalProfileShape,
  homeAddress: optionalText(300),
  emergencyContactName: optionalText(120),
  emergencyContactPhone: optionalPhoneSchema,
});
