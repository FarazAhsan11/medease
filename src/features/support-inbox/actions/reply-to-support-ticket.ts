"use server";

import { refresh } from "next/cache";

import { supportReplyEmail } from "@/features/support-inbox/emails/support-reply-email";
import { supportReplySchema } from "@/features/support-inbox/schemas/support-inbox";
import { checkSupportAdmin } from "@/features/support-inbox/lib/support-admin.server";
import {
  EMAIL_SUPPRESSED_MESSAGE,
  supportErrorMessages,
} from "@/features/support-inbox/lib/support-inbox";
import { databaseErrorState } from "@/lib/database-errors";
import { getSupportEmail } from "@/lib/env.server";
import { withFormErrors } from "@/lib/form-action.server";
import { validationError, type FormState } from "@/lib/form-state";
import { sendMail } from "@/lib/mailer.server";
import { createClient } from "@/lib/supabase/server";

// The reply is saved first, then emailed; a failed email leaves it marked
// "not sent" on the ticket so the admin can send it again, and nothing is lost.
export const replyToSupportTicket = withFormErrors(
  async (_previousState: FormState, formData: FormData) => {
    const parsed = supportReplySchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return validationError(parsed.error);

    const check = await checkSupportAdmin();
    if (check.error) return check.error;

    const supabase = await createClient();
    const { data, error } = await supabase.rpc("admin_reply_support_ticket", {
      p_id: parsed.data.ticketId,
      p_body: parsed.data.body,
    });
    if (error) {
      return databaseErrorState(
        error,
        supportErrorMessages,
        "Replying to a ticket",
      );
    }

    const saved = data[0];
    let sent: boolean;
    try {
      sent = await sendMail({
        to: saved.email,
        kind: "account",
        replyTo: getSupportEmail() ?? undefined,
        ...supportReplyEmail(saved.reference, parsed.data.body),
      });
    } catch {
      // sendMail has logged the failure by code.
      refresh();
      // A success, not an error: the reply is saved, so the form clears and
      // a second press can't save it again.
      return {
        status: "success",
        code: "email_failed",
        message:
          "Reply saved, but the email didn't go out. Use “Send again” on it.",
      };
    }

    if (!sent) {
      refresh();
      return {
        status: "success",
        code: "email_suppressed",
        message: `Reply saved, but not emailed. ${EMAIL_SUPPRESSED_MESSAGE}`,
      };
    }

    const { error: markError } = await supabase.rpc(
      "admin_mark_support_reply_emailed",
      { p_reply_id: saved.reply_id },
    );
    if (markError) {
      console.error("Marking a reply emailed failed:", markError.code);
    }

    refresh();
    return { status: "success", message: "Reply sent." };
  },
);
