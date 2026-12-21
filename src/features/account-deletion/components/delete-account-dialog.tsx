"use client";

import { Loader2Icon } from "lucide-react";
import { useState } from "react";

import { FormField, fieldErrorProps } from "@/components/shared/form-field";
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
import { PasswordInput } from "@/features/auth/components/password-input";
import { useFormAction } from "@/hooks/use-form-action";
import { initialFormState } from "@/lib/form-state";

import { requestAccountDeletion } from "../actions/account-deletion";

export function DeleteAccountDialog() {
  const [open, setOpen] = useState(false);
  const { pending, onSubmit, fieldError } = useFormAction(
    requestAccountDeletion,
    initialFormState,
  );

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger
        render={
          <Button variant="ghost" className="w-fit text-destructive">
            Delete account
          </Button>
        }
      />
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete your account?</AlertDialogTitle>
          <AlertDialogDescription>
            We&apos;ll delete it in 14 days, and you can cancel until then.
            Your profile, family members, addresses, documents and messages are
            removed. Records of care you received are kept as the law requires.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <form
          method="post"
          onSubmit={onSubmit}
          className="grid gap-4"
          noValidate
        >
          <FormField
            id="delete-account-password"
            label="Your password"
            error={fieldError("password")}
          >
            <PasswordInput
              id="delete-account-password"
              name="password"
              autoComplete="current-password"
              required
              {...fieldErrorProps(
                "delete-account-password",
                fieldError("password"),
              )}
            />
          </FormField>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Keep it</AlertDialogCancel>
            <Button
              type="submit"
              variant="destructive"
              disabled={pending}
              className="gap-2"
            >
              {pending && <Loader2Icon className="animate-spin" aria-hidden />}
              {pending ? "Deleting…" : "Delete in 14 days"}
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
