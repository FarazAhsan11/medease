"use client";

import { Loader2Icon } from "lucide-react";
import { useState } from "react";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cancelCertificate } from "@/features/certificates/actions/cancel-certificate";
import { useFormAction } from "@/hooks/use-form-action";
import { initialFormState } from "@/lib/form-state";

type CancelCertificateDialogProps = {
  certificateId: string;
  patientName: string;
};

export function CancelCertificateDialog({
  certificateId,
  patientName,
}: CancelCertificateDialogProps) {
  const [open, setOpen] = useState(false);
  const { pending, onSubmit, fieldError } = useFormAction(
    cancelCertificate,
    initialFormState,
    { onSuccess: () => setOpen(false) },
  );
  const id = `cancel-certificate-${certificateId}`;
  const error = fieldError("reason");

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
          />
        }
      >
        Cancel certificate
      </AlertDialogTrigger>
      <AlertDialogContent>
        <form method="post" onSubmit={onSubmit} className="grid gap-4">
          <input type="hidden" name="certificateId" value={certificateId} />
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel this certificate?</AlertDialogTitle>
            <AlertDialogDescription>
              {patientName} will be told, and anyone checking its code will see
              it was cancelled. This can&apos;t be undone; you can issue a new
              one while the appointment is still open for it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor={id}>Reason for the patient</Label>
            <Textarea
              id={id}
              name="reason"
              rows={3}
              required
              maxLength={500}
              placeholder="e.g. Wrong dates. I've issued a corrected certificate."
              aria-invalid={Boolean(error)}
              aria-describedby={`${id}-hint`}
            />
            <p
              id={`${id}-hint`}
              className={
                error
                  ? "text-xs text-destructive"
                  : "text-xs text-muted-foreground"
              }
            >
              {error ?? "The patient sees this reason in the app."}
            </p>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>
              Keep certificate
            </AlertDialogCancel>
            <Button
              type="submit"
              variant="destructive"
              disabled={pending}
              className="gap-2"
            >
              {pending && <Loader2Icon className="animate-spin" aria-hidden />}
              {pending ? "Cancelling…" : "Cancel certificate"}
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
