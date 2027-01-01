"use server";

import { refresh } from "next/cache";

import { supportReplyEmail } from "@/features/support-inbox/emails/support-reply-email";
import {
  getSupportReplies,
  getSupportTicket,
} from "@/features/support-inbox/data/support-inbox";
import { supportResendSchema } from "@/features/support-inbox/schemas/support-inbox";
import { checkSupportAdmin } from "@/features/support-inbox/lib/support-admin.server";
import {
  EMAIL_SUPPRESSED_MESSAGE,
  supportErrorMessages,
} from "@/features/support-inbox/lib/support-inbox";
import { getSupportEmail } from "@/lib/env.server";
import { withFormErrors } from "@/lib/form-action.server";
import { formError, validationError, type FormState } from "@/lib/form-state";
import { sendMail } from "@/lib/mailer.server";
import { createClient } from "@/lib/supabase/server";

// Sends a saved reply whose email failed. A reply that already went out is
// never sent twice.
export const resendSupportReply = withFormErrors(
  async (_previousState: FormState, formData: FormData) => {
    const parsed = supportResendSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return validationError(parsed.error);

    const check = await checkSupportAdmin();
    if (check.error) return check.error;

    const { ticketId, replyId } = parsed.data;
    const [ticket, replies] = await Promise.all([
      getSupportTicket(ticketId),
      getSupportReplies(ticketId),
    ]);
    const reply = replies.find((candidate) => candidate.id === replyId);
    if (!ticket || !reply) {
      return formError(supportErrorMessages.reply_not_found, "reply_not_found");
    }
    if (reply.emailedAt) {
      refresh();
      return { status: "success", message: "That reply was already sent." };
    }

    let sent: boolean;
    try {
      sent = await sendMail({
        to: ticket.email,
        kind: "account",
        replyTo: getSupportEmail() ?? undefined,
        ...supportReplyEmail(ticket.reference, reply.body),
      });
    } catch {
      return formError(
        "The email still didn't go out. Please try again in a few minutes.",
        "email_failed",
      );
    }
    if (!sent) return formError(EMAIL_SUPPRESSED_MESSAGE, "email_suppressed");

    const { error } = await (
      await createClient()
    ).rpc("admin_mark_support_reply_emailed", { p_reply_id: replyId });
    if (error) console.error("Marking a reply emailed failed:", error.code);

    refresh();
    return { status: "success", message: "Reply sent." };
  },
);
