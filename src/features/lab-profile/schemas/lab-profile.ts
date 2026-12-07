import { z } from "zod";

import {
  accreditationBodies,
  branchKinds,
  MAX_ABOUT,
  MAX_BRANCH_RANGES,
  MIN_OPEN_MINUTES,
  parseCoordinates,
} from "@/features/lab-profile/lib/lab-profile";
import { cities } from "@/lib/cities";
import { checkWeek, weeklyRangesSchema } from "@/lib/weekly-hours";

const optionalId = z
  .string()
  .trim()
  .optional()
  .transform((value) => value || null)
  .pipe(z.uuid().nullable());

const phone = z
  .string()
  .trim()
  .min(7, "Enter a phone number with the area code.")
  .max(20, "That phone number is too long.");

export const labDetailsSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Enter your lab's name.")
    .max(120, "Use 120 characters or fewer."),
  contactPerson: z
    .string()
    .trim()
    .min(1, "Enter who patients and MedEase should ask for.")
    .max(120, "Use 120 characters or fewer."),
  phone,
  about: z
    .string()
    .trim()
    .max(MAX_ABOUT, `Use ${MAX_ABOUT} characters or fewer.`)
    .transform((value) => value || null),
});

export const branchSchema = z
  .object({
    id: optionalId,
    name: z
      .string()
      .trim()
      .min(1, "Name the branch, for example by its area.")
      .max(80, "Use 80 characters or fewer."),
    kind: z.enum(branchKinds, "Choose branch or collection centre."),
    streetAddress: z
      .string()
      .trim()
      .min(1, "Enter the street address.")
      .max(160, "Use 160 characters or fewer."),
    area: z
      .string()
      .trim()
      .min(1, "Enter the area or neighbourhood.")
      .max(80, "Use 80 characters or fewer."),
    city: z.enum(cities, "Choose a city from the list."),
    phone: z
      .string()
      .trim()
      .transform((value) => value || null)
      .pipe(phone.nullable()),
    coordinates: z
      .string()
      .transform((value, context) => {
        const parsed = parseCoordinates(value);
        if (parsed === undefined) {
          context.addIssue({
            code: "custom",
            message: "Paste them as latitude, longitude, like 31.5204, 74.3587.",
          });
          return z.NEVER;
        }
        return parsed;
      })
      .refine(
        (value) =>
          value === null ||
          (value.latitude >= 23 &&
            value.latitude <= 38 &&
            value.longitude >= 60 &&
            value.longitude <= 78),
        "That spot isn't in Pakistan. Check the order: latitude first.",
      ),
    listed: z.enum(["true", "false"]).transform((value) => value === "true"),
    ranges: weeklyRangesSchema(MAX_BRANCH_RANGES),
  })
  .superRefine((data, context) => {
    checkWeek(data.ranges, MIN_OPEN_MINUTES, context);
    if (data.listed && data.ranges.length === 0) {
      context.addIssue({
        code: "custom",
        path: ["ranges"],
        message:
          "Add opening hours before listing this branch, or unlist it for now.",
      });
    }
  });

export const idSchema = z.object({ id: z.uuid() });

export const accreditationSchema = z.object({
  id: optionalId,
  body: z.enum(accreditationBodies, "Choose who accredited your lab."),
  standard: z
    .string()
    .trim()
    .min(1, "Enter the standard, for example ISO 15189.")
    .max(60, "Use 60 characters or fewer."),
  certificateNumber: z
    .string()
    .trim()
    .min(1, "Enter the certificate or lab number.")
    .max(40, "Use 40 characters or fewer."),
  validUntil: z.iso.date("Enter the date it's valid until."),
});

export const accreditationReviewSchema = z.object({
  id: z.uuid(),
  decision: z.enum(["approved", "rejected"]),
  updatedAt: z.iso.datetime({ offset: true }),
  note: z
    .string()
    .trim()
    .max(500, "Use 500 characters or fewer.")
    .optional()
    .transform((value) => value || null),
});
