"use client";

import { Loader2Icon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { saveAppointmentNotes } from "@/features/appointments/actions/save-appointment-notes";
import { NOTES_MAX_LENGTH } from "@/features/appointments/lib/appointment-notes";
import { useFormAction } from "@/hooks/use-form-action";
import { initialFormState } from "@/lib/form-state";

type AppointmentNotesFormProps = {
  appointmentId: string;
  notes: string;
  // Shown under the label: when the notes lock.
  hint: string;
};

export function AppointmentNotesForm({
  appointmentId,
  notes,
  hint,
}: AppointmentNotesFormProps) {
  const { pending, onSubmit, fieldError } = useFormAction(
    saveAppointmentNotes,
    initialFormState,
  );
  const id = `notes-${appointmentId}`;

  return (
    <form method="post" onSubmit={onSubmit} className="grid gap-1.5">
      <input type="hidden" name="appointmentId" value={appointmentId} />
      <Label htmlFor={id}>Consultation notes</Label>
      <Textarea
        // Remount with fresh notes after a save or refresh.
        key={notes}
        id={id}
        name="notes"
        rows={4}
        maxLength={NOTES_MAX_LENGTH}
        defaultValue={notes}
        placeholder="Symptoms, findings, advice…"
        aria-invalid={Boolean(fieldError("notes"))}
        aria-describedby={`${id}-hint`}
      />
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">
        {hint}
      </p>
      <Button
        type="submit"
        variant="outline"
        size="sm"
        disabled={pending}
        className="mt-1 w-fit gap-1.5"
      >
        {pending && <Loader2Icon className="animate-spin" aria-hidden />}
        {pending ? "Saving…" : "Save notes"}
      </Button>
    </form>
  );
}
