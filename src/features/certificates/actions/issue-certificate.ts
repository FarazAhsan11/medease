"use server";

import { refresh } from "next/cache";

import { certificateErrorMessages } from "@/features/certificates/lib/certificate-errors";
import { issueCertificateSchema } from "@/features/certificates/schemas/certificate";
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

// The database checks the caller is the appointment's doctor, the visit
// window and the dates, then tells the patient in the app (never by email).
export const issueCertificate = withFormErrors(
  async (_previousState: FormState, formData: FormData) => {
    const parsed = issueCertificateSchema.safeParse(
      Object.fromEntries(formData),
    );
    if (!parsed.success) return validationError(parsed.error);

    const user = await requireRole("doctor");
    if (await isRateLimited(rateLimits.certificateUser, user.id)) {
      return formError(RATE_LIMITED_MESSAGE, "rate_limited");
    }

    const { appointmentId, kind, startsOn, endsOn, remark } = parsed.data;
    const supabase = await createClient();
    const { error } = await supabase.rpc("issue_medical_certificate", {
      p_appointment_id: appointmentId,
      p_kind: kind,
      p_starts_on: startsOn,
      p_ends_on: endsOn,
      p_remark: remark,
    });
    if (error) {
      return databaseErrorState(
        error,
        certificateErrorMessages,
        "Issuing a medical certificate",
      );
    }

    refresh();
    return {
      status: "success",
      message:
        "Certificate issued. The patient can see and print it in the app.",
    };
  },
);
