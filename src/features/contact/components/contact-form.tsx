"use client";

import { CheckCircle2Icon, Loader2Icon, SendIcon } from "lucide-react";
import { useState } from "react";

import { FormField, fieldErrorProps } from "@/components/shared/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useFormAction } from "@/hooks/use-form-action";
import { initialFormState } from "@/lib/form-state";

import { sendContactMessage } from "../actions/send-contact-message";

export function ContactForm() {
  const [sent, setSent] = useState<string | null>(null);
  const { pending, onSubmit, fieldError } = useFormAction(
    sendContactMessage,
    initialFormState,
    { onSuccess: (state) => setSent(state.message ?? "Message sent.") },
  );

  if (sent) {
    return (
      <div role="status" className="rounded-2xl border bg-card p-6 sm:p-8">
        <CheckCircle2Icon className="size-8 text-success" aria-hidden />
        <h2 className="mt-3 text-lg font-semibold">Thanks for writing to us</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {sent} We&apos;ve emailed you a copy of the reference and will reply
          to that address, usually within one working day.
        </p>
        <Button
          type="button"
          variant="outline"
          className="mt-5 w-fit"
          onClick={() => setSent(null)}
        >
          Send another message
        </Button>
      </div>
    );
  }

  const field = (id: string, name: string) => ({
    id: `contact-${id}`,
    name,
    required: true,
    ...fieldErrorProps(`contact-${id}`, fieldError(name)),
  });

  return (
    <div className="rounded-2xl border bg-card p-6 sm:p-8">
      <h2 className="text-lg font-semibold">Send us a message</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        We usually respond within one working day. Please don&apos;t include
        medical details: for those, message your doctor from your account. In an
        emergency, call Rescue 1122.
      </p>

      <form method="post" onSubmit={onSubmit} className="mt-6 grid gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            id="contact-name"
            label="Full name"
            error={fieldError("name")}
          >
            <Input
              {...field("name", "name")}
              autoComplete="name"
              maxLength={100}
              placeholder="Ali Raza"
            />
          </FormField>
          <FormField
            id="contact-email"
            label="Email"
            error={fieldError("email")}
          >
            <Input
              {...field("email", "email")}
              type="email"
              autoComplete="email"
              maxLength={254}
              placeholder="you@example.com"
            />
          </FormField>
        </div>
        <FormField
          id="contact-subject"
          label="Subject"
          error={fieldError("subject")}
        >
          <Input
            {...field("subject", "subject")}
            maxLength={150}
            placeholder="How can we help?"
          />
        </FormField>
        <FormField
          id="contact-message"
          label="Message"
          error={fieldError("message")}
        >
          <Textarea
            {...field("message", "message")}
            rows={5}
            maxLength={4000}
            placeholder="Tell us a bit more…"
          />
        </FormField>
        <Button
          type="submit"
          disabled={pending}
          className="h-9 w-full gap-2 sm:w-fit sm:px-5"
        >
          {pending ? (
            <Loader2Icon className="animate-spin" aria-hidden />
          ) : (
            <SendIcon aria-hidden />
          )}
          {pending ? "Sending…" : "Send message"}
        </Button>
      </form>
    </div>
  );
}
