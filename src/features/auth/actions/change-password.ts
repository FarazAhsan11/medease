"use server";

import { authFormError } from "@/features/auth/lib/auth-error";
import { checkPassword } from "@/features/auth/lib/check-password.server";
import { breachedPasswordError } from "@/features/auth/lib/breached-password.server";
import { changePasswordSchema } from "@/features/auth/schemas/password";
import { getSessionUser } from "@/lib/auth/session";
import { withFormErrors } from "@/lib/form-action.server";
import { formError, validationError, type FormState } from "@/lib/form-state";
import {
  isRateLimited,
  RATE_LIMITED_MESSAGE,
  rateLimits,
} from "@/lib/rate-limit.server";
import { recordSecurityEvent } from "@/lib/security-events.server";
import { createClient } from "@/lib/supabase/server";

export const changePassword = withFormErrors(
  async (_previousState: FormState, formData: FormData) => {
    const parsed = changePasswordSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return validationError(parsed.error);

    const user = await getSessionUser();
    if (!user) {
      return formError(
        "Your session has expired. Please log in again.",
        "session_expired",
      );
    }

    if (await isRateLimited(rateLimits.passwordChangeUser, user.id)) {
      return formError(RATE_LIMITED_MESSAGE, "rate_limited");
    }

    // Confirm it's really them before changing the password.
    const verifyError = await checkPassword(
      user.email,
      parsed.data.currentPassword,
    );

    if (verifyError?.code === "invalid_credentials") {
      return {
        status: "error",
        code: verifyError.code,
        message: "Your current password is incorrect.",
        fieldErrors: {
          currentPassword: ["Your current password is incorrect."],
        },
      };
    }
    if (verifyError) return authFormError(verifyError);

    const breached = await breachedPasswordError(parsed.data.password);
    if (breached) return breached;

    const supabase = await createClient();
    const { error } = await supabase.auth.updateUser({
      password: parsed.data.password,
    });
    if (error?.code === "same_password") {
      return {
        status: "error",
        code: error.code,
        message: "Your new password must be different from your current one.",
        fieldErrors: {
          password: ["Choose a password you haven't used before."],
        },
      };
    }
    if (error) return authFormError(error);

    await recordSecurityEvent(user.id, "auth.password_changed");

    return { status: "success", message: "Your password has been updated." };
  },
);
