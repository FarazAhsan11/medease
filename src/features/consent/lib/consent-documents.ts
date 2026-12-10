import type { DashboardRole } from "@/config/dashboards";

// Slugs from src/features/legal/data. Keep in step with the check on
// user_consents.document in the database.
export type ConsentDocument =
  | "terms"
  | "privacy"
  | "telemedicine-consent"
  | "partner-terms"
  | typeof AI_ASSISTANT_NOTICE;

export const TELEMEDICINE_CONSENT = "telemedicine-consent";

// AI-04: not asked at sign-up. A patient accepts it before their first chat.
export const AI_ASSISTANT_NOTICE = "ai-assistant-notice";

// Admins are staff, created by `npm run admin:create`, so sign-up doesn't apply.
export const requiredConsents: Record<
  DashboardRole,
  readonly ConsentDocument[]
> = {
  patient: ["terms", "privacy", TELEMEDICINE_CONSENT],
  doctor: ["terms", "privacy", "partner-terms"],
  lab: ["terms", "privacy", "partner-terms"],
  admin: [],
};
