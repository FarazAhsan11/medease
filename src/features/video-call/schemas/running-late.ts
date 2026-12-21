import { z } from "zod";

import { RUNNING_LATE_MINUTES } from "@/features/video-call/lib/running-late";

export const runningLateSchema = z.object({
  appointmentId: z.uuid(),
  minutes: z.coerce
    .number()
    .int()
    .refine(
      (value) => (RUNNING_LATE_MINUTES as readonly number[]).includes(value),
      "Choose how late you'll be.",
    ),
});
