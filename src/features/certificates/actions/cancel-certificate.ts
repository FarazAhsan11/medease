"use server";

import { refresh } from "next/cache";

import { certificateErrorMessages } from "@/features/certificates/lib/certificate-errors";
import { cancelCertificateSchema } from "@/features/certificates/schemas/certificate";
import { requireRole } from "@/lib/auth/session";
import { databaseErrorState } from "@/lib/database-errors";
import { withFormErrors } from "@/lib/form-action.server";
import { formError, validationError, type FormState } from "@/lib/form-state";
import {
  isRateLimited,
  RATE_LIMITED_MESSAGE,
  rateLimits,
} from "@/lib/rate-limit.server";
import { createClient } from "@/lib/supabase/server";

// Only the issuing doctor can cancel, and only an active certificate; the
// database checks both. Its code then shows as cancelled at /verify.
export const cancelCertificate = withFormErrors(
  async (_previousState: FormState, formData: FormData) => {
    const parsed = cancelCertificateSchema.safeParse(
      Object.fromEntries(formData),
    );
    if (!parsed.success) return validationError(parsed.error);

    const user = await requireRole("doctor");
    if (await isRateLimited(rateLimits.certificateUser, user.id)) {
      return formError(RATE_LIMITED_MESSAGE, "rate_limited");
    }

    const supabase = await createClient();
    const { error } = await supabase.rpc("cancel_medical_certificate", {
      p_certificate_id: parsed.data.certificateId,
      p_reason: parsed.data.reason,
    });
    if (error) {
      return databaseErrorState(
        error,
        certificateErrorMessages,
        "Cancelling a medical certificate",
      );
    }

    refresh();
    return { status: "success", message: "Certificate cancelled." };
  },
);
