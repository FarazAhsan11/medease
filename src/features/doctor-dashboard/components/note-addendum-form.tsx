"use client";

import { Loader2Icon } from "lucide-react";
import { useRef } from "react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { addNoteAddendum } from "@/features/appointments/actions/add-note-addendum";
import { ADDENDUM_MAX_LENGTH } from "@/features/appointments/lib/appointment-notes";
import { useFormAction } from "@/hooks/use-form-action";
import { initialFormState } from "@/lib/form-state";

type NoteAddendumFormProps = {
  appointmentId: string;
};

export function NoteAddendumForm({ appointmentId }: NoteAddendumFormProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const { pending, onSubmit, fieldError } = useFormAction(
    addNoteAddendum,
    initialFormState,
    { onSuccess: () => formRef.current?.reset() },
  );
  const id = `addendum-${appointmentId}`;
  const error = fieldError("body");

  return (
    <form
      ref={formRef}
      method="post"
      onSubmit={onSubmit}
      className="grid gap-1.5"
    >
      <input type="hidden" name="appointmentId" value={appointmentId} />
      <Label htmlFor={id}>Add an addendum</Label>
      <Textarea
        id={id}
        name="body"
        rows={3}
        required
        maxLength={ADDENDUM_MAX_LENGTH}
        placeholder="A later result, a correction or a clarification…"
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      {error && (
        <p id={`${id}-error`} className="text-xs text-destructive">
          {error}
        </p>
      )}
      <Button
        type="submit"
        variant="outline"
        size="sm"
        disabled={pending}
        className="mt-1 w-fit gap-1.5"
      >
        {pending && <Loader2Icon className="animate-spin" aria-hidden />}
        {pending ? "Adding…" : "Add addendum"}
      </Button>
    </form>
  );
}
