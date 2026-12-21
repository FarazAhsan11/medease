import { z } from "zod";

export const requestAccountDeletionSchema = z.object({
  password: z.string().min(1, "Enter your password.").max(72),
});
