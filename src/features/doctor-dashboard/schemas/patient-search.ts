import { z } from "zod";

export const PATIENT_SEARCH_MAX_LENGTH = 80;

export const patientSearchSchema = z.object({
  query: z.string().trim().min(1).max(PATIENT_SEARCH_MAX_LENGTH),
  page: z.number().int().min(1).max(10_000),
  // Only the people on one account, when opened from a conversation.
  accountId: z.uuid().optional(),
});
