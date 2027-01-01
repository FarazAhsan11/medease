"use server";

import { databaseErrorState } from "@/lib/database-errors";
import { UNEXPECTED_ERROR_MESSAGE } from "@/lib/errors";
import { getSupportEmail } from "@/lib/env.server";
import { botCheckError } from "@/lib/bot-check.server";
import { withFormErrors } from "@/lib/form-action.server";
import { formError, validationError, type FormState } from "@/lib/form-state";
import { sendMailAfterResponse } from "@/lib/mailer.server";
import {
  RATE_LIMITED_MESSAGE,
  isIpRateLimited,
  rateLimits,
} from "@/lib/rate-limit.server";
import { createAdminClient } from "@/lib/supabase/admin";

import {
  contactReceivedEmail,
  contactTeamEmail,
} from "../emails/contact-emails";
import { contactMessageSchema } from "../schemas/contact";

const messages: Record<string, string> = {
  too_many_tickets:
    "You've sent several messages today. Please wait for our reply, or try again tomorrow.",
};

// SUP-02. Open to everyone, so every guard sits before the write: the form
// checks, then BotID, then the per-IP limit; the database checks again and
// caps one address per day.
export const sendContactMessage = withFormErrors(
  async (_previousState: FormState, formData: FormData) => {
    const parsed = contactMessageSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return validationError(parsed.error);

    const bot = await botCheckError("contact");
    if (bot) return bot;

    if (await isIpRateLimited(rateLimits.contactIp)) {
      return formError(RATE_LIMITED_MESSAGE, "rate_limited");
    }

    const ticket = parsed.data;
    const { data: reference, error } = await createAdminClient().rpc(
      "create_support_ticket",
      {
        p_name: ticket.name,
        p_email: ticket.email,
        p_subject: ticket.subject,
        p_message: ticket.message,
      },
    );
    if (error) return databaseErrorState(error, messages, "Contact form");
    if (!reference)
      return formError(UNEXPECTED_ERROR_MESSAGE, "unexpected_error");

    sendMailAfterResponse([
      {
        to: ticket.email,
        // Anyone can type any address here, so a spam report stops these.
        kind: "update",
        content: contactReceivedEmail(ticket.name, reference),
      },
      {
        to: getSupportEmail(),
        kind: "internal",
        replyTo: ticket.email,
        content: contactTeamEmail({ ...ticket, reference }),
      },
    ]);

    return {
      status: "success",
      message: `Message sent. Your reference is ${reference}.`,
    };
  },
);
