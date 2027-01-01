"use client";

import { Loader2Icon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { resumeEmails } from "@/features/email-delivery/actions/resume-emails";
import { useFormAction } from "@/hooks/use-form-action";
import { initialFormState } from "@/lib/form-state";

export function ResumeEmailsButton() {
  const { pending, onSubmit } = useFormAction(resumeEmails, initialFormState);

  return (
    <form method="post" onSubmit={onSubmit}>
      <Button
        type="submit"
        variant="outline"
        disabled={pending}
        className="h-9"
      >
        {pending && <Loader2Icon className="animate-spin" aria-hidden />}
        Turn emails back on
      </Button>
    </form>
  );
}
