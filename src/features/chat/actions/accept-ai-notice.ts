"use server";

import { redirect } from "next/navigation";

import { patientRoutes } from "@/config/routes";
import { AI_ASSISTANT_NOTICE } from "@/features/consent/lib/consent-documents";
import { withVersions } from "@/features/consent/lib/consent-versions";
import { consentFormSchema } from "@/features/consent/schemas/consent";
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

// AI-04. Recorded once per version in user_consents, like the other documents.
export const acceptAiNotice = withFormErrors(
  async (_previousState: FormState, formData: FormData) => {
    const user = await requireRole("patient");
    if (await isRateLimited(rateLimits.aiNoticeUser, user.id)) {
      return formError(RATE_LIMITED_MESSAGE);
    }

    const parsed = consentFormSchema([AI_ASSISTANT_NOTICE]).safeParse(
      Object.fromEntries(formData),
    );
    if (!parsed.success) return validationError(parsed.error);

    const supabase = await createClient();
    const { error } = await supabase.rpc("accept_consents", {
      p_consents: withVersions([AI_ASSISTANT_NOTICE]),
    });
    if (error) {
      return databaseErrorState(
        error,
        {
          invalid_consent:
            "We couldn't save that. Please reload the page and try again.",
        },
        "AI notice",
      );
    }

    redirect(patientRoutes.talkToAi);
  },
);
