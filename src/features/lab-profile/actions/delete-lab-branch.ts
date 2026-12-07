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

// Removes a branch with no visits still to come.
export const deleteLabBranch = withFormErrors(
  async (_previousState: FormState, formData: FormData) => {
    const parsed = idSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) {
      return formError(labProfileErrorMessages.branch_not_found);
    }

    const { user } = await requireLabMember("profile");
    if (await isRateLimited(rateLimits.catalogUser, user.id)) {
      return formError(RATE_LIMITED_MESSAGE, "rate_limited");
    }

    const supabase = await createClient();
    const { error } = await supabase.rpc("delete_lab_branch", {
      p_branch_id: parsed.data.id,
    });
    if (error) {
      return databaseErrorState(
        error,
        labProfileErrorMessages,
        "Deleting a branch",
      );
    }

    refresh();
    return { status: "success", message: "Branch removed." };
  },
);
