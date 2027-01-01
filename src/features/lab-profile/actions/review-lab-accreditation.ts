"use server";

import { refresh } from "next/cache";

import { accreditationReviewErrorMessages } from "@/features/lab-profile/lib/lab-profile";
import { accreditationReviewSchema } from "@/features/lab-profile/schemas/lab-profile";
import { getSessionUser } from "@/lib/auth/session";
import { databaseErrorState } from "@/lib/database-errors";
import { withFormErrors } from "@/lib/form-action.server";
import { formError, validationError, type FormState } from "@/lib/form-state";
import {
  isRateLimited,
  RATE_LIMITED_MESSAGE,
  rateLimits,
} from "@/lib/rate-limit.server";
import { createClient } from "@/lib/supabase/server";

// admin_review_lab_accreditation re-checks the admin, refuses a version the
// admin didn't see, audits the decision and puts a notice in the lab's bell.
export const reviewLabAccreditation = withFormErrors(
  async (_previousState: FormState, formData: FormData) => {
    const parsed = accreditationReviewSchema.safeParse(
      Object.fromEntries(formData),
    );
    if (!parsed.success) return validationError(parsed.error);

    const user = await getSessionUser();
    if (user?.role !== "admin") {
      return formError(accreditationReviewErrorMessages.not_admin, "not_admin");
    }

    if (await isRateLimited(rateLimits.reviewAdminUser, user.id)) {
      return formError(RATE_LIMITED_MESSAGE, "rate_limited");
    }

    const { id, decision, updatedAt, note } = parsed.data;
    const supabase = await createClient();
    const { error } = await supabase.rpc("admin_review_lab_accreditation", {
      p_id: id,
      p_decision: decision,
      p_updated_at: updatedAt,
      p_note: note,
    });
    if (error) {
      return databaseErrorState(
        error,
        accreditationReviewErrorMessages,
        "Reviewing an accreditation",
      );
    }

    refresh();
    return {
      status: "success",
      message: decision === "approved" ? "Approved." : "Rejected.",
    };
  },
);
