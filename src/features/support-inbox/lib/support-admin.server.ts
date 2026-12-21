import "server-only";

import { supportErrorMessages } from "@/features/support-inbox/lib/support-inbox";
import { getSessionUser } from "@/lib/auth/session";
import { formError, type FormState } from "@/lib/form-state";
import {
  RATE_LIMITED_MESSAGE,
  isRateLimited,
  rateLimits,
} from "@/lib/rate-limit.server";

// Every inbox action starts here. The database checks the admin again; this
// gives a friendly answer first and counts the write against the admin's limit.
export async function checkSupportAdmin(): Promise<
  { error: FormState } | { error?: undefined; adminId: string }
> {
  const user = await getSessionUser();
  if (user?.role !== "admin") {
    return { error: formError(supportErrorMessages.not_admin, "not_admin") };
  }
  if (await isRateLimited(rateLimits.supportAdminUser, user.id)) {
    return { error: formError(RATE_LIMITED_MESSAGE, "rate_limited") };
  }

  return { adminId: user.id };
}
