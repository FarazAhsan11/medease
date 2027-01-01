"use server";

import { redirect } from "next/navigation";

import { patientRoutes } from "@/config/routes";
import { authFormError } from "@/features/auth/lib/auth-error";
import { checkPassword } from "@/features/auth/lib/check-password.server";
import { requireRole } from "@/lib/auth/session";
import { databaseErrorState } from "@/lib/database-errors";
import { CLINIC_TIMEZONE, formatDate } from "@/lib/datetime";
import { getSiteUrl } from "@/lib/env.server";
import { setFlash } from "@/lib/flash.server";
import { withFormErrors } from "@/lib/form-action.server";
import { formError, validationError, type FormState } from "@/lib/form-state";
import { sendMailAfterResponse } from "@/lib/mailer.server";
import {
  RATE_LIMITED_MESSAGE,
  isRateLimited,
  rateLimits,
} from "@/lib/rate-limit.server";
import { createClient } from "@/lib/supabase/server";

import { deletionScheduledEmail } from "../emails/account-deletion-emails";
import { requestAccountDeletionSchema } from "../schemas/account-deletion";

const messages: Record<string, string> = {
  deletion_already_requested: "Your account is already scheduled for deletion.",
  upcoming_visits:
    "You have a visit booked. Cancel it first, then delete your account.",
  open_lab_bookings:
    "You have a lab visit booked. Cancel it first, then delete your account.",
  no_deletion_requested: "Your account isn't scheduled for deletion.",
  deletion_in_progress:
    "Your account is already being deleted, so this can't be undone.",
};

const deletionError = (error: Parameters<typeof databaseErrorState>[0]) =>
  databaseErrorState(error, messages, "Account deletion");

export const requestAccountDeletion = withFormErrors(
  async (_previousState: FormState, formData: FormData) => {
    const user = await requireRole("patient");

    const parsed = requestAccountDeletionSchema.safeParse(
      Object.fromEntries(formData),
    );
    if (!parsed.success) return validationError(parsed.error);

    if (await isRateLimited(rateLimits.accountDeletionUser, user.id)) {
      return formError(RATE_LIMITED_MESSAGE, "rate_limited");
    }

    const verifyError = await checkPassword(user.email, parsed.data.password);
    if (verifyError?.code === "invalid_credentials") {
      return {
        status: "error",
        code: verifyError.code,
        message: "Your password is incorrect.",
        fieldErrors: { password: ["Your password is incorrect."] },
      };
    }
    if (verifyError) return authFormError(verifyError);

    const supabase = await createClient();
    const { data: deleteAfter, error } = await supabase.rpc(
      "request_account_deletion",
    );
    if (error) return deletionError(error);

    // The session's address is the account's current one.
    const deleteOn = formatDate(deleteAfter, CLINIC_TIMEZONE);
    sendMailAfterResponse([
      {
        to: user.email,
        kind: "account",
        content: deletionScheduledEmail(
          deleteOn,
          new URL(patientRoutes.settings, getSiteUrl()).toString(),
        ),
      },
    ]);

    await setFlash(
      "success",
      `Your account will be deleted on ${deleteOn}. You can cancel until then.`,
    );
    redirect(patientRoutes.settings);
  },
);

export const cancelAccountDeletion = withFormErrors<FormState, FormData>(
  async () => {
    const user = await requireRole("patient");

    if (await isRateLimited(rateLimits.accountDeletionUser, user.id)) {
      return formError(RATE_LIMITED_MESSAGE, "rate_limited");
    }

    const supabase = await createClient();
    const { error } = await supabase.rpc("cancel_account_deletion");
    if (error) return deletionError(error);

    await setFlash("success", "Your account won't be deleted.");
    redirect(patientRoutes.settings);
  },
);
