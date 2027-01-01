import { scrubText } from "@/lib/error-tracking/scrub";

// PRV-01. What a log line may say about an error. Messages from Postgres,
// Supabase and JSON parsing can quote the value that failed, which may be
// someone's name or number, so the data in them is removed. Our own codes
// ("slot_taken") come through unchanged.
export function errorText(error: unknown): string {
  const message =
    typeof error === "object" && error !== null && "message" in error
      ? error.message
      : null;
  return typeof message === "string" ? scrubText(message) : "unknown";
}
