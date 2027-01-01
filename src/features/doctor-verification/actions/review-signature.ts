"use server";

import { redirect } from "next/navigation";

import { adminRoutes } from "@/config/routes";
import { DOCUMENTS_BUCKET } from "@/features/doctor-verification/lib/document-rules";
import { notifyDoctorSignatureReviewed } from "@/features/doctor-verification/lib/verification-notifications";
import { reviewSignatureSchema } from "@/features/doctor-verification/schemas/verification";
import { getSessionUser } from "@/lib/auth/session";
import { databaseErrorState } from "@/lib/database-errors";
import { setFlash } from "@/lib/flash.server";
import { withFormErrors } from "@/lib/form-action.server";
import { formError, validationError, type FormState } from "@/lib/form-state";
import {
  isRateLimited,
  RATE_LIMITED_MESSAGE,
  rateLimits,
} from "@/lib/rate-limit.server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const messages: Record<string, string> = {
  not_admin: "Please pass your two-factor check first.",
  doctor_not_found: "We couldn't find this doctor.",
  doctor_not_approved:
    "This doctor isn't approved yet. Their signature is checked with their documents.",
  no_signature_pending: "There's no new signature to check.",
  note_required: "Tell the doctor what's wrong with it.",
  details_changed:
    "The doctor has sent another signature since you opened this page. Reload to see it.",
};

type SignatureReview = { email: string | null; discarded_path: string | null };

// admin_review_signature re-checks the admin and that this is the signature
// they saw, and writes the audit log entry. A dropped file is deleted only
// after that, so the secret key is used only once the admin has been checked.
export const reviewSignature = withFormErrors(
  async (_previousState: FormState, formData: FormData) => {
    const parsed = reviewSignatureSchema.safeParse(
      Object.fromEntries(formData),
    );
    if (!parsed.success) return validationError(parsed.error);

    const user = await getSessionUser();
    if (user?.role !== "admin") {
      return formError("Only admins can check signatures.", "not_admin");
    }

    if (await isRateLimited(rateLimits.reviewAdminUser, user.id)) {
      return formError(RATE_LIMITED_MESSAGE, "rate_limited");
    }

    const { doctorId, submittedAt, decision, note } = parsed.data;
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("admin_review_signature", {
      p_doctor_id: doctorId,
      p_decision: decision,
      p_submitted_at: submittedAt,
      p_note: note,
    });
    if (error) {
      return databaseErrorState(error, messages, "Checking a signature");
    }

    const { email, discarded_path } = data as SignatureReview;
    if (discarded_path?.startsWith(`${doctorId}/signature-`)) {
      await createAdminClient()
        .storage.from(DOCUMENTS_BUCKET)
        .remove([discarded_path]);
    }

    notifyDoctorSignatureReviewed(email);

    await setFlash("success", "Decision saved. We've emailed the doctor.");
    redirect(adminRoutes.doctor(doctorId));
  },
);
