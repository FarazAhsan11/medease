"use server";

import { refresh } from "next/cache";

import { supportCloseSchema } from "@/features/support-inbox/schemas/support-inbox";
import { checkSupportAdmin } from "@/features/support-inbox/lib/support-admin.server";
import { supportErrorMessages } from "@/features/support-inbox/lib/support-inbox";
import { databaseErrorState } from "@/lib/database-errors";
import { withFormErrors } from "@/lib/form-action.server";
import { validationError, type FormState } from "@/lib/form-state";
import { createClient } from "@/lib/supabase/server";

export const closeSupportTicket = withFormErrors(
  async (_previousState: FormState, formData: FormData) => {
    const parsed = supportCloseSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return validationError(parsed.error);

    const check = await checkSupportAdmin();
    if (check.error) return check.error;

    const { ticketId, close } = parsed.data;
    const { error } = await (
      await createClient()
    ).rpc("admin_close_support_ticket", { p_id: ticketId, p_close: close });
    if (error) {
      return databaseErrorState(
        error,
        supportErrorMessages,
        "Closing a ticket",
      );
    }

    refresh();
    return {
      status: "success",
      message: close ? "Ticket closed." : "Ticket reopened.",
    };
  },
);
