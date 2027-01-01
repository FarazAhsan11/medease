"use server";

import { refresh } from "next/cache";

import { getSessionUser, requireRole } from "@/lib/auth/session";
import { databaseErrorState } from "@/lib/database-errors";
import { withFormErrors } from "@/lib/form-action.server";
import { formError, type FormState } from "@/lib/form-state";
import {
  isRateLimited,
  RATE_LIMITED_MESSAGE,
  rateLimits,
} from "@/lib/rate-limit.server";
import { createClient } from "@/lib/supabase/server";

const messages = {
  resumed_recently:
    "You turned emails back on less than a day ago and they still aren't arriving. Try again tomorrow, or contact support to change your address.",
};

// The database works out the address from the session, so nobody can turn on
// emails to someone else.
export const resumeEmails = withFormErrors(
  // useFormAction passes the previous state and the form; neither is needed.
  async (): Promise<FormState> => {
    const sessionUser = await getSessionUser();
    const user = await requireRole(sessionUser?.role ?? "patient");

    if (await isRateLimited(rateLimits.emailResumeUser, user.id)) {
      return formError(RATE_LIMITED_MESSAGE, "rate_limited");
    }

    const { error } = await (await createClient()).rpc("resume_my_emails");
    if (error) {
      return databaseErrorState(error, messages, "Turning emails back on");
    }

    refresh();
    return { status: "success", message: "Emails are back on." };
  },
);
