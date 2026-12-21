import { z } from "zod";

import { emailSchema } from "@/features/auth/schemas/sign-in";

// The same limits as `create_support_ticket`, which checks them again.
export const contactMessageSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Enter your name.")
    .max(100, "Use 100 characters or fewer."),
  email: emailSchema.pipe(z.string().max(254, "That address is too long.")),
  subject: z
    .string()
    .trim()
    .min(1, "Enter a subject.")
    .max(150, "Use 150 characters or fewer."),
  message: z
    .string()
    .trim()
    .min(10, "Write at least a sentence so we can help.")
    .max(4000, "Use 4,000 characters or fewer."),
});
