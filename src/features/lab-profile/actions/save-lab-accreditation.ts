"use server";

import { refresh } from "next/cache";

import { labProfileErrorMessages } from "@/features/lab-profile/lib/lab-profile";
import { accreditationSchema } from "@/features/lab-profile/schemas/lab-profile";
import { requireLabMember } from "@/features/lab-staff/lib/lab-member.server";
import { databaseErrorState } from "@/lib/database-errors";
import { withFormErrors } from "@/lib/form-action.server";
import { formError, validationError, type FormState } from "@/lib/form-state";
import {
  isRateLimited,
  RATE_LIMITED_MESSAGE,
  rateLimits,
} from "@/lib/rate-limit.server";
import { createClient } from "@/lib/supabase/server";

// Adds or changes an accreditation. Either way an admin checks it before it
// shows to patients.
export const saveLabAccreditation = withFormErrors(
  async (_previousState: FormState, formData: FormData) => {
    const parsed = accreditationSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return validationError(parsed.error);

    const { user } = await requireLabMember("profile");
    if (await isRateLimited(rateLimits.catalogUser, user.id)) {
      return formError(RATE_LIMITED_MESSAGE, "rate_limited");
    }

    const accreditation = parsed.data;
    const supabase = await createClient();
    const { error } = await supabase.rpc("save_lab_accreditation", {
      p_id: accreditation.id,
      p_body: accreditation.body,
      p_standard: accreditation.standard,
      p_certificate_number: accreditation.certificateNumber,
      p_valid_until: accreditation.validUntil,
    });
    if (error) {
      return databaseErrorState(
        error,
        labProfileErrorMessages,
        "Saving an accreditation",
      );
    }

    refresh();
    return {
      status: "success",
      message: "Sent for checking. It shows on your page once approved.",
    };
  },
);
