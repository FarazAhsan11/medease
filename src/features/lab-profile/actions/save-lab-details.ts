"use server";

import { refresh } from "next/cache";

import { requireLabMember } from "@/features/lab-staff/lib/lab-member.server";
import { labProfileErrorMessages } from "@/features/lab-profile/lib/lab-profile";
import { labDetailsSchema } from "@/features/lab-profile/schemas/lab-profile";
import { databaseErrorState } from "@/lib/database-errors";
import { withFormErrors } from "@/lib/form-action.server";
import { formError, validationError, type FormState } from "@/lib/form-state";
import {
  isRateLimited,
  RATE_LIMITED_MESSAGE,
  rateLimits,
} from "@/lib/rate-limit.server";
import { createClient } from "@/lib/supabase/server";

// The lab's name, contact person, phone and about. The name changes only while
// the lab is under review; the database refuses it after.
export const saveLabDetails = withFormErrors(
  async (_previousState: FormState, formData: FormData) => {
    const parsed = labDetailsSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return validationError(parsed.error);

    const { user } = await requireLabMember("profile");
    if (await isRateLimited(rateLimits.catalogUser, user.id)) {
      return formError(RATE_LIMITED_MESSAGE, "rate_limited");
    }

    const details = parsed.data;
    const supabase = await createClient();
    const { error } = await supabase.rpc("save_lab_details", {
      p_lab_name: details.name,
      p_contact_person: details.contactPerson,
      p_phone: details.phone,
      p_about: details.about,
    });
    if (error) {
      return databaseErrorState(
        error,
        labProfileErrorMessages,
        "Saving lab details",
      );
    }

    refresh();
    return { status: "success", message: "Details saved." };
  },
);
