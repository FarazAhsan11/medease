"use server";

import { refresh } from "next/cache";

import { labProfileErrorMessages } from "@/features/lab-profile/lib/lab-profile";
import { idSchema } from "@/features/lab-profile/schemas/lab-profile";
import { requireLabMember } from "@/features/lab-staff/lib/lab-member.server";
import { databaseErrorState } from "@/lib/database-errors";
import { withFormErrors } from "@/lib/form-action.server";
import { formError, type FormState } from "@/lib/form-state";
import {
  isRateLimited,
  RATE_LIMITED_MESSAGE,
  rateLimits,
} from "@/lib/rate-limit.server";
import { createClient } from "@/lib/supabase/server";

export const deleteLabAccreditation = withFormErrors(
  async (_previousState: FormState, formData: FormData) => {
    const parsed = idSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) {
      return formError(labProfileErrorMessages.accreditation_not_found);
    }

    const { user } = await requireLabMember("profile");
    if (await isRateLimited(rateLimits.catalogUser, user.id)) {
      return formError(RATE_LIMITED_MESSAGE, "rate_limited");
    }

    const supabase = await createClient();
    const { error } = await supabase.rpc("delete_lab_accreditation", {
      p_id: parsed.data.id,
    });
    if (error) {
      return databaseErrorState(
        error,
        labProfileErrorMessages,
        "Deleting an accreditation",
      );
    }

    refresh();
    return { status: "success", message: "Accreditation removed." };
  },
);
