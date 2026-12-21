"use client";

import { Loader2Icon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useFormAction } from "@/hooks/use-form-action";
import { initialFormState, type FormState } from "@/lib/form-state";

type SupportTicketButtonProps = {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  // Sent with the click: the ticket id and what to do with it.
  fields: Record<string, string>;
  label: string;
  variant?: "default" | "outline" | "ghost";
};

// One small action on a ticket (take, release, close, reopen, send again).
export function SupportTicketButton({
  action,
  fields,
  label,
  variant = "outline",
}: SupportTicketButtonProps) {
  const { pending, onSubmit } = useFormAction(action, initialFormState);

  return (
    <form method="post" onSubmit={onSubmit}>
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <Button type="submit" variant={variant} size="sm" disabled={pending}>
        {pending && <Loader2Icon className="animate-spin" aria-hidden />}
        {label}
      </Button>
    </form>
  );
}
