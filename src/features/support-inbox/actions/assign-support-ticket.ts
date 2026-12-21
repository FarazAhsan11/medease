"use server";

import { refresh } from "next/cache";

import { supportAssignSchema } from "@/features/support-inbox/schemas/support-inbox";
import { checkSupportAdmin } from "@/features/support-inbox/lib/support-admin.server";
import { supportErrorMessages } from "@/features/support-inbox/lib/support-inbox";
import { databaseErrorState } from "@/lib/database-errors";
import { withFormErrors } from "@/lib/form-action.server";
import { validationError, type FormState } from "@/lib/form-state";
import { createClient } from "@/lib/supabase/server";

// Take a ticket, or give it back. The database refuses a ticket a colleague
// holds and audits each change.
export const assignSupportTicket = withFormErrors(
  async (_previousState: FormState, formData: FormData) => {
    const parsed = supportAssignSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return validationError(parsed.error);

    const check = await checkSupportAdmin();
    if (check.error) return check.error;

    const { ticketId, assign } = parsed.data;
    const { error } = await (
      await createClient()
    ).rpc("admin_assign_support_ticket", { p_id: ticketId, p_assign: assign });
    if (error) {
      return databaseErrorState(
        error,
        supportErrorMessages,
        "Assigning a ticket",
      );
    }

    refresh();
    return {
      status: "success",
      message: assign ? "The ticket is yours." : "Ticket released.",
    };
  },
);
