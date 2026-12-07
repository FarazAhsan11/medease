"use server";

import { redirect } from "next/navigation";

import { labRoutes } from "@/config/routes";
import { labProfileErrorMessages } from "@/features/lab-profile/lib/lab-profile";
import { branchSchema } from "@/features/lab-profile/schemas/lab-profile";
import { requireLabMember } from "@/features/lab-staff/lib/lab-member.server";
import { databaseErrorState } from "@/lib/database-errors";
import { setFlash } from "@/lib/flash.server";
import { withFormErrors } from "@/lib/form-action.server";
import { formError, validationError, type FormState } from "@/lib/form-state";
import {
  isRateLimited,
  RATE_LIMITED_MESSAGE,
  rateLimits,
} from "@/lib/rate-limit.server";
import { createClient } from "@/lib/supabase/server";
import { parseRangesField } from "@/lib/weekly-hours";

// Adds a branch, or saves one when an id is given, with its week of opening
// hours in the same call. Booked visits stay as they are.
export const saveLabBranch = withFormErrors(
  async (_previousState: FormState, formData: FormData) => {
    const parsed = branchSchema.safeParse({
      ...Object.fromEntries(formData),
      ranges: parseRangesField(formData.get("ranges")),
    });
    if (!parsed.success) {
      const rangeError = parsed.error.issues.find(
        (issue) => issue.path[0] === "ranges",
      );
      return rangeError
        ? formError(rangeError.message, "invalid_schedule")
        : validationError(parsed.error);
    }

    const { user } = await requireLabMember("profile");
    if (await isRateLimited(rateLimits.catalogUser, user.id)) {
      return formError(RATE_LIMITED_MESSAGE, "rate_limited");
    }

    const branch = parsed.data;
    const supabase = await createClient();
    const { error } = await supabase.rpc("save_lab_branch", {
      p_branch_id: branch.id,
      p_name: branch.name,
      p_kind: branch.kind,
      p_street_address: branch.streetAddress,
      p_area: branch.area,
      p_city: branch.city,
      p_phone: branch.phone,
      p_latitude: branch.coordinates?.latitude ?? null,
      p_longitude: branch.coordinates?.longitude ?? null,
      p_listed: branch.listed,
      p_ranges: branch.ranges,
    });
    if (error) {
      return databaseErrorState(
        error,
        labProfileErrorMessages,
        "Saving a branch",
      );
    }

    await setFlash("success", branch.id ? "Branch saved." : "Branch added.");
    redirect(labRoutes.profile);
  },
);
