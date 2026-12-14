"use server";

import { z } from "zod";

import { getDoctorVerification } from "@/features/doctor-verification/data/verification";
import { createDocumentUpload } from "@/features/doctor-verification/lib/doctor-documents";
import { isAllowedFile } from "@/features/doctor-verification/lib/document-rules";
import type { PreparedUploadsState } from "@/features/doctor-verification/schemas/verification";
import { getSessionUser } from "@/lib/auth/session";
import { withFormErrors } from "@/lib/form-action.server";
import { formError } from "@/lib/form-state";
import {
  isRateLimited,
  RATE_LIMITED_MESSAGE,
  rateLimits,
} from "@/lib/rate-limit.server";
import { createAdminClient } from "@/lib/supabase/admin";

const requestedSignatureSchema = z
  .object({ type: z.string(), size: z.number() })
  .refine(({ type, size }) => isAllowedFile("signature", type, size));

// Hands the browser a signed upload link for a new signature. Any doctor who
// hasn't been turned down can send one.
export const prepareSignatureUpload = withFormErrors<
  PreparedUploadsState,
  unknown
>(async (_previousState, input) => {
  const parsed = requestedSignatureSchema.safeParse(input);
  if (!parsed.success) {
    return formError("Check your file and try again.", "validation_failed");
  }

  const user = await getSessionUser();
  if (user?.role !== "doctor") {
    return formError("Only doctors can upload a signature.", "not_doctor");
  }

  if (await isRateLimited(rateLimits.uploadUser, user.id)) {
    return formError(RATE_LIMITED_MESSAGE, "rate_limited");
  }

  const verification = await getDoctorVerification(user.id);
  if (!verification || verification.status === "rejected") {
    return formError(
      "Your account wasn't approved, so you can't add a signature. Please contact support.",
      "verification_closed",
    );
  }

  const upload = await createDocumentUpload(
    createAdminClient(),
    user.id,
    "signature",
    parsed.data.type,
  );
  return { status: "success", uploads: [upload] };
});
