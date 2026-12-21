"use client";

import { Loader2Icon, SendIcon } from "lucide-react";
import { useState } from "react";

import { FormField, fieldErrorProps } from "@/components/shared/form-field";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useFormAction } from "@/hooks/use-form-action";
import { initialFormState } from "@/lib/form-state";

import { replyToSupportTicket } from "../actions/reply-to-support-ticket";

export function SupportReplyForm({ ticketId }: { ticketId: string }) {
  // Remounting the form after a successful send clears the text.
  const [formKey, setFormKey] = useState(0);
  const { pending, onSubmit, fieldError } = useFormAction(
    replyToSupportTicket,
    initialFormState,
    { onSuccess: () => setFormKey((key) => key + 1) },
  );

  return (
    <form
      key={formKey}
      method="post"
      onSubmit={onSubmit}
      className="grid gap-3 px-5 py-4"
    >
      <input type="hidden" name="ticketId" value={ticketId} />
      <FormField
        id="support-reply"
        label="Reply by email"
        hint="Sent to the address above and kept on the ticket. Don't include health details: point them to their account instead."
        error={fieldError("body")}
      >
        <Textarea
          id="support-reply"
          name="body"
          rows={6}
          maxLength={4000}
          required
          {...fieldErrorProps("support-reply", fieldError("body"))}
        />
      </FormField>
      <Button type="submit" disabled={pending} className="w-fit gap-2">
        {pending ? (
          <Loader2Icon className="animate-spin" aria-hidden />
        ) : (
          <SendIcon aria-hidden />
        )}
        Send reply
      </Button>
    </form>
  );
}
