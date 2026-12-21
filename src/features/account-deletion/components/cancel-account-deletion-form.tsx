"use client";

import { Loader2Icon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useFormAction } from "@/hooks/use-form-action";
import { initialFormState } from "@/lib/form-state";

import { cancelAccountDeletion } from "../actions/account-deletion";

export function CancelAccountDeletionForm() {
  const { pending, onSubmit } = useFormAction(
    cancelAccountDeletion,
    initialFormState,
  );

  return (
    <form method="post" onSubmit={onSubmit}>
      <Button
        type="submit"
        variant="outline"
        disabled={pending}
        className="w-fit gap-2"
      >
        {pending && <Loader2Icon className="animate-spin" aria-hidden />}
        {pending ? "Cancelling…" : "Keep my account"}
      </Button>
    </form>
  );
}
