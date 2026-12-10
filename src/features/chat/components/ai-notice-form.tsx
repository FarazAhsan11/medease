"use client";

import { Loader2Icon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { ConsentFields } from "@/features/consent/components/consent-fields";
import { AI_ASSISTANT_NOTICE } from "@/features/consent/lib/consent-documents";
import { useFormAction } from "@/hooks/use-form-action";
import { initialFormState } from "@/lib/form-state";

import { acceptAiNotice } from "../actions/accept-ai-notice";

export function AiNoticeForm() {
  const { pending, onSubmit, fieldError } = useFormAction(
    acceptAiNotice,
    initialFormState,
  );

  return (
    <form method="post" onSubmit={onSubmit} className="grid gap-4" noValidate>
      <ConsentFields
        idPrefix="ai-notice"
        documents={[AI_ASSISTANT_NOTICE]}
        fieldError={fieldError}
      />
      <Button type="submit" disabled={pending} className="w-fit gap-2">
        {pending && <Loader2Icon className="animate-spin" aria-hidden />}
        {pending ? "Saving…" : "Start chatting"}
      </Button>
    </form>
  );
}
