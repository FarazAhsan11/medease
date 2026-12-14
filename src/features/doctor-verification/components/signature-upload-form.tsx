"use client";

import { Loader2Icon } from "lucide-react";
import { useRef } from "react";

import { FormField, fieldErrorProps } from "@/components/shared/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { uploadSignature } from "@/features/doctor-verification/lib/upload-signature";
import { useFormAction } from "@/hooks/use-form-action";
import { initialFormState } from "@/lib/form-state";

export function SignatureUploadForm({
  hasSignature,
}: {
  hasSignature: boolean;
}) {
  const form = useRef<HTMLFormElement>(null);
  const { pending, onSubmit, fieldError } = useFormAction(
    uploadSignature,
    initialFormState,
    { onSuccess: () => form.current?.reset() },
  );
  const error = fieldError("signature");

  return (
    <form
      method="post"
      ref={form}
      onSubmit={onSubmit}
      className="grid gap-3"
      noValidate
    >
      <FormField
        id="signature"
        label={hasSignature ? "New signature" : "Signature"}
        hint="Sign in dark ink on plain white paper and take a clear photo, or use a PNG. Up to 1 MB."
        error={error}
      >
        <Input
          id="signature"
          name="signature"
          type="file"
          accept="image/png,image/jpeg,image/webp"
          {...fieldErrorProps("signature", error)}
        />
      </FormField>
      <div className="flex justify-end">
        <Button type="submit" disabled={pending} className="gap-2">
          {pending && <Loader2Icon className="animate-spin" aria-hidden />}
          {pending ? "Uploading…" : "Send signature"}
        </Button>
      </div>
    </form>
  );
}
